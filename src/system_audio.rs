// WASAPI process loopback. Runs in the app process on its own thread.
use crate::capture::{FRAME, Source};
use std::{
    collections::{BTreeMap, VecDeque},
    io,
    sync::atomic::{AtomicBool, Ordering},
};
use wasapi::*;

/// Process loopback works from Windows 10 version 2004 (build 19041), the
/// same floor as the application audio capture of other screen recorders.
pub fn supported() -> bool {
    use windows_sys::{Wdk::System::SystemServices::RtlGetVersion, Win32::System::SystemInformation::OSVERSIONINFOW};
    let mut v: OSVERSIONINFOW = unsafe { std::mem::zeroed() };
    v.dwOSVersionInfoSize = std::mem::size_of::<OSVERSIONINFOW>() as u32;
    unsafe { RtlGetVersion(&mut v) == 0 && v.dwBuildNumber >= 19041 }
}

/// Visible top-level windows with a title: (handle, owner PID, title).
fn windows() -> Vec<(isize, u32, String)> {
    use windows_sys::Win32::{
        Foundation::{HWND, LPARAM},
        UI::WindowsAndMessaging::{
            EnumWindows, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
            IsWindowVisible,
        },
    };
    unsafe extern "system" fn each(hwnd: HWND, data: LPARAM) -> i32 {
        unsafe {
            let list = &mut *(data as *mut Vec<(isize, u32, String)>);
            if IsWindowVisible(hwnd) == 0 {
                return 1;
            }
            let len = GetWindowTextLengthW(hwnd);
            if len <= 0 || len > 512 {
                return 1;
            }
            let mut buf = vec![0u16; len as usize + 1];
            let n = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if n > 0 && pid != 0 {
                list.push((hwnd as isize, pid, String::from_utf16_lossy(&buf[..n as usize])));
            }
            1
        }
    }
    let mut list: Vec<(isize, u32, String)> = Vec::new();
    unsafe { EnumWindows(Some(each), &mut list as *mut _ as LPARAM) };
    list
}

/// Parent PID and executable name of every process.
fn processes() -> BTreeMap<u32, (Option<u32>, String)> {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate};
    let Ok(mut sys) = sysinfo::System::new() else {
        return BTreeMap::new();
    };
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().without_tasks(),
    );
    sys.processes()
        .iter()
        .map(|(pid, p)| {
            (
                pid.as_u32(),
                (p.parent().map(|x| x.as_u32()), p.name().to_string_lossy().into_owned()),
            )
        })
        .collect()
}

/// True when `pid` is this app or runs under it, as the WebView2 processes do.
fn ours(pid: u32, all: &BTreeMap<u32, (Option<u32>, String)>) -> bool {
    let own = std::process::id();
    let mut current = Some(pid);
    for _ in 0..32 {
        match current {
            Some(p) if p == own => return true,
            Some(p) => current = all.get(&p).and_then(|x| x.0),
            None => return false,
        }
    }
    false
}

/// The process behind the window the person picked in the capture dialog.
/// Chromium names a window capture "window:<handle>:<n>"; other engines use
/// the window title. A whole screen has no single owner.
pub async fn window(label: &str) -> io::Result<Source> {
    let label = label.trim().to_string();
    tokio::task::spawn_blocking(move || {
        let list = windows();
        let handle = label
            .strip_prefix("window:")
            .and_then(|r| r.split(':').next())
            .and_then(|n| n.parse::<isize>().ok());
        let found = handle
            .and_then(|h| list.iter().find(|w| w.0 == h))
            .or_else(|| list.iter().find(|w| w.2 == label))
            .or_else(|| list.iter().find(|w| !label.is_empty() && w.2.contains(&label)))
            .ok_or_else(|| io::Error::other("Janela não encontrada."))?;
        if ours(found.1, &processes()) {
            return Err(io::Error::other("Escolha uma janela que não seja o Lume."));
        }
        Ok(Source {
            id: found.1.into(),
            label: found.2.clone(),
        })
    })
    .await
    .map_err(io::Error::other)?
}

fn list(kind: &str) -> Result<Vec<Source>, Box<dyn std::error::Error>> {
    initialize_mta().ok()?;
    let own = std::process::id();
    let all = processes();
    let titles: BTreeMap<u32, String> = windows().into_iter().map(|w| (w.1, w.2)).rev().collect();
    let mut seen = BTreeMap::new();
    let e = DeviceEnumerator::new()?;
    for dev in &e.get_device_collection(Direction::Render)? {
        let Ok(dev) = dev else { continue };
        let Ok(ss) = dev
            .get_iaudiosessionmanager()
            .and_then(|m| m.get_audiosessionenumerator())
        else {
            continue;
        };
        for x in &ss {
            let Ok(x) = x else { continue };
            if x.get_state()? != SessionState::Active {
                continue;
            }
            let id = x.get_process_id()?;
            if id == 0 || id == own {
                continue;
            }
            let identifier = x.get_session_identifier().unwrap_or_default();
            let file = identifier
                .rsplit('\\')
                .next()
                .unwrap_or("")
                .split('%')
                .next()
                .unwrap_or("");
            let label = if file.to_ascii_lowercase().contains(".exe") {
                file.to_string()
            } else {
                x.get_display_name().unwrap_or_default()
            };
            let lower = label.to_ascii_lowercase();
            // The app window plays the call through WebView2. Never offer it.
            if lower.contains("lume")
                || ours(id, &all)
                || (kind == "window" && lower.contains("msedgewebview2"))
            {
                continue;
            }
            // Name it by its window, or its parent's: browsers play sound
            // from a helper process under the main one.
            let parent = all.get(&id).and_then(|p| p.0);
            let title = titles.get(&id).or_else(|| parent.and_then(|p| titles.get(&p)));
            let name = label.trim_end_matches(".exe").trim_end_matches(".EXE");
            let shown = match title {
                Some(t) if !t.eq_ignore_ascii_case(name) => format!("{name} — {t}"),
                _ => name.to_string(),
            };
            seen.insert(
                id,
                Source {
                    id: id.into(),
                    label: shown,
                },
            );
        }
    }
    Ok(seen.into_values().collect())
}

pub async fn sessions(kind: &str) -> io::Result<Vec<Source>> {
    let kind = kind.to_string();
    tokio::task::spawn_blocking(move || list(&kind).map_err(|e| io::Error::other(e.to_string())))
        .await
        .map_err(io::Error::other)?
}

/// Blocks until `stop` is set or the stream fails. include_tree false
/// captures everything except the process tree of `pid`.
pub fn capture(
    pid: u32,
    include_tree: bool,
    stop: &AtomicBool,
    mut out: impl FnMut(&[u8]),
) -> Result<(), Box<dyn std::error::Error>> {
    initialize_mta().ok()?;
    if pid == 0 {
        return Err("PID".into());
    }
    let mut audio = AudioClient::new_application_loopback_client(pid, include_tree)?;
    let format = WaveFormat::new(32, 32, SampleType::Float, 48000, 2, None);
    audio.initialize_client(
        &format,
        Direction::Capture,
        StreamMode::EventsShared {
            autoconvert: true,
            buffer_duration_hns: 0,
        },
        None,
    )?;
    let handle = audio.set_get_eventhandle()?;
    let source = audio.get_audiocaptureclient()?;
    let mut bytes = VecDeque::with_capacity(32768);
    audio.start_stream()?;
    while !stop.load(Ordering::SeqCst) {
        match handle.wait_for_event(200) {
            Ok(()) => {}
            Err(WasapiError::EventTimeout) => continue,
            Err(e) => return Err(e.into()),
        }
        while source.get_next_packet_size()?.unwrap_or(0) > 0 {
            source.read_from_device_to_deque(&mut bytes)?;
            while bytes.len() >= FRAME {
                out(&bytes.make_contiguous()[..FRAME]);
                bytes.drain(..FRAME);
            }
        }
    }
    let _ = audio.stop_stream();
    Ok(())
}
