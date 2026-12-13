// WASAPI process loopback. Runs in the app process on its own thread.
use crate::capture::{FRAME, Source};
use std::{
    collections::{BTreeMap, VecDeque},
    io,
    sync::atomic::{AtomicBool, Ordering},
};
use wasapi::*;

/// Process loopback exists from Windows build 20348.
pub fn supported() -> bool {
    use windows_sys::{Wdk::System::SystemServices::RtlGetVersion, Win32::System::SystemInformation::OSVERSIONINFOW};
    let mut v: OSVERSIONINFOW = unsafe { std::mem::zeroed() };
    v.dwOSVersionInfoSize = std::mem::size_of::<OSVERSIONINFOW>() as u32;
    unsafe { RtlGetVersion(&mut v) == 0 && v.dwBuildNumber >= 20348 }
}

fn list(kind: &str) -> Result<Vec<Source>, Box<dyn std::error::Error>> {
    initialize_mta().ok()?;
    let own = std::process::id();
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
            if lower.contains("lume") || (kind == "window" && lower.contains("msedgewebview2")) {
                continue;
            }
            seen.insert(
                id,
                Source {
                    id: id.into(),
                    label: format!("{label} • PID {id}"),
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
