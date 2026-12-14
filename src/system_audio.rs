// Native audio bridge. Output is ephemeral interleaved stereo f32le, 48 kHz.

#[cfg(windows)]
mod platform {
    use serde_json::json;
    use std::{
        collections::VecDeque,
        io::{self, Write},
    };
    use wasapi::*;

    pub fn run(args: &[String]) -> Result<(), Box<dyn std::error::Error>> {
        initialize_mta().ok()?;
        if args[1] == "--sessions" {
            let mut seen = std::collections::BTreeMap::new();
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
                    if id == 0 {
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
                    seen.insert(
                        id,
                        json!({"id":id,"label":format!("{} • PID {}",label,id)}),
                    );
                }
            }
            println!(
                "{}",
                serde_json::to_string(&seen.into_values().collect::<Vec<_>>())?
            );
            return Ok(());
        }
        let pid = args.get(2).ok_or("PID")?.parse::<u32>()?;
        if pid == 0 {
            return Err("PID".into());
        }
        let mut audio = AudioClient::new_application_loopback_client(pid, args[1] == "--include")?;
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
        let mut out = io::stdout().lock();
        audio.start_stream()?;
        loop {
            handle.wait_for_event(8000)?;
            while source.get_next_packet_size()?.unwrap_or(0) > 0 {
                source.read_from_device_to_deque(&mut bytes)?;
                while bytes.len() >= 3840 {
                    out.write_all(&bytes.make_contiguous()[..3840])?;
                    bytes.drain(..3840);
                }
                out.flush()?;
            }
        }
    }
}

#[cfg(all(target_os = "macos", lume_macos_audio))]
mod platform {
    use serde_json::{Value, json};
    use std::{
        collections::BTreeMap,
        ffi::{CStr, c_char, c_int, c_void},
    };

    type SessionCb = unsafe extern "C" fn(u32, *const c_char, *mut c_void);

    unsafe extern "C" {
        fn lume_macos_sessions(
            cb: SessionCb,
            ctx: *mut c_void,
            err_buf: *mut c_char,
            err_cap: usize,
        ) -> c_int;
        fn lume_macos_capture(
            pid: u32,
            include_mode: c_int,
            err_buf: *mut c_char,
            err_cap: usize,
        ) -> c_int;
    }

    unsafe extern "C" fn collect_session(pid: u32, label: *const c_char, ctx: *mut c_void) {
        if pid == 0 || label.is_null() || ctx.is_null() {
            return;
        }
        let (seen, name) = unsafe {
            (
                &mut *ctx.cast::<BTreeMap<u32, Value>>(),
                CStr::from_ptr(label).to_string_lossy(),
            )
        };
        let clean = name.trim();
        let display = if clean.is_empty() { "Áudio" } else { clean };
        seen.insert(
            pid,
            json!({"id": pid, "label": format!("{display} • PID {pid}")}),
        );
    }

    fn c_error(buf: &mut [c_char]) -> String {
        if let Some(last) = buf.last_mut() {
            *last = 0;
        }
        unsafe { CStr::from_ptr(buf.as_ptr()) }
            .to_string_lossy()
            .into_owned()
    }

    pub fn run(args: &[String]) -> Result<(), Box<dyn std::error::Error>> {
        let mut err = [0 as c_char; 256];
        if args[1] == "--sessions" {
            let mut seen: BTreeMap<u32, Value> = BTreeMap::new();
            let rc = unsafe {
                lume_macos_sessions(
                    collect_session,
                    (&raw mut seen).cast::<c_void>(),
                    err.as_mut_ptr(),
                    err.len(),
                )
            };
            if rc != 0 {
                return Err(c_error(&mut err).into());
            }
            println!(
                "{}",
                serde_json::to_string(&seen.into_values().collect::<Vec<_>>())?
            );
            return Ok(());
        }
        let pid = args.get(2).ok_or("PID")?.parse::<u32>()?;
        if pid == 0 {
            return Err("PID".into());
        }
        let include = c_int::from(args[1] == "--include");
        let rc = unsafe { lume_macos_capture(pid, include, err.as_mut_ptr(), err.len()) };
        if rc != 0 {
            return Err(c_error(&mut err).into());
        }
        Ok(())
    }
}

#[cfg(all(target_os = "macos", not(lume_macos_audio)))]
mod platform {
    pub fn run(_args: &[String]) -> Result<(), Box<dyn std::error::Error>> {
        Err("Áudio por processo indisponível nesta build sem SDK macOS.".into())
    }
}

pub fn run(args: &[String]) -> Result<(), Box<dyn std::error::Error>> {
    platform::run(args)
}
