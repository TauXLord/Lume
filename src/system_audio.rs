// Native audio bridge. Output is ephemeral interleaved stereo f32le, 48 kHz.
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
                seen.insert(id, json!({"id":id,"label":format!("{} • PID {}",label,id)}));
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
