// Per-application sound for screen sharing. Output is interleaved stereo
// f32le at 48 kHz, sent to the page in binary frames:
// [i32 source id LE][u32 zero][samples]. Nothing is stored on disk.
use axum::extract::ws::Message;
use std::io;
use tokio::sync::mpsc;

#[derive(Clone)]
pub struct Source {
    pub id: i64,
    pub label: String,
    #[cfg(target_os = "linux")]
    pub monitor: String,
}
impl Source {
    /// This app and its child processes. Only used to exclude them.
    pub fn this_app() -> Self {
        Self {
            id: -1,
            label: String::new(),
            #[cfg(target_os = "linux")]
            monitor: String::new(),
        }
    }
}

/// A running capture. Dropping it stops the capture.
pub struct Job(#[allow(dead_code)] Stop);
#[cfg(not(any(windows, target_os = "macos")))]
type Stop = tokio::task::AbortHandle;
#[cfg(any(windows, target_os = "macos"))]
type Stop = std::sync::Arc<std::sync::atomic::AtomicBool>;
impl Drop for Job {
    fn drop(&mut self) {
        #[cfg(not(any(windows, target_os = "macos")))]
        self.0.abort();
        #[cfg(any(windows, target_os = "macos"))]
        self.0.store(true, std::sync::atomic::Ordering::SeqCst);
    }
}

pub type Out = mpsc::Sender<Message>;
pub const FRAME: usize = 3840; // 10 ms of stereo f32 at 48 kHz

// [i32 source][u32 group][f32 stereo samples]. A group is one mix; two can
// run while the page swaps the shared window.
fn frame(group: u32, id: i64, data: &[u8]) -> Message {
    let mut v = Vec::with_capacity(8 + data.len());
    v.extend_from_slice(&(id as i32).to_le_bytes());
    v.extend_from_slice(&group.to_le_bytes());
    v.extend_from_slice(data);
    Message::Binary(v.into())
}
fn ended(group: u32, id: i64) -> Message {
    Message::Text(format!(r#"{{"t":"ended","group":{group},"id":{id}}}"#).into())
}
/// Real-time audio: drop a frame instead of queueing when the page is slow.
fn deliver(out: &Out, group: u32, id: i64, data: &[u8]) {
    let _ = out.try_send(frame(group, id, data));
}

#[cfg(target_os = "linux")]
mod imp {
    use super::*;
    use serde_json::Value;
    use std::{path::Path, process::Stdio, time::Duration};
    use tokio::{io::AsyncReadExt, process::Command, time::timeout};

    const PACTL: &str = "/usr/bin/pactl";
    const PAREC: &str = "/usr/bin/parec";

    pub fn supported() -> bool {
        Path::new(PACTL).exists() && Path::new(PAREC).exists()
    }
    async fn pactl(args: &[&str]) -> io::Result<Vec<u8>> {
        let out = timeout(
            Duration::from_millis(4500),
            Command::new(PACTL)
                .args(args)
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .kill_on_drop(true)
                .output(),
        )
        .await
        .map_err(|_| io::Error::other("pactl"))??;
        if !out.status.success() || out.stdout.len() > 1_500_000 {
            return Err(io::Error::other("pactl"));
        }
        Ok(out.stdout)
    }
    async fn list(kind: &str) -> io::Result<Vec<Value>> {
        let raw = pactl(&["--format=json", "list", kind]).await?;
        serde_json::from_slice(&raw).map_err(io::Error::other)
    }
    pub async fn sessions(_: &str) -> io::Result<Vec<Source>> {
        let (sinks, inputs) = tokio::try_join!(list("sinks"), list("sink-inputs"))?;
        Ok(inputs
            .iter()
            .filter_map(|x| {
                let props = &x["properties"];
                let sink = sinks.iter().find(|s| s["index"] == x["sink"])?;
                let app = props["application.name"]
                    .as_str()
                    .or(props["application.process.binary"].as_str())
                    .unwrap_or("Áudio");
                let lower = app.to_lowercase();
                if lower.contains("lume") || lower.contains("electron") {
                    return None;
                }
                let id = x["index"].as_i64().filter(|&i| (0..=i32::MAX as i64).contains(&i))?;
                Some(Source {
                    id,
                    label: format!("{app} • fluxo {id}"),
                    monitor: format!("{}.monitor", sink["name"].as_str()?),
                })
            })
            .collect())
    }
    /// The monitor of the default output: everything that plays on it.
    pub async fn window(_: &str) -> io::Result<Source> {
        Err(io::Error::other("Indisponível"))
    }
    pub async fn whole() -> io::Result<Source> {
        let name = String::from_utf8(pactl(&["get-default-sink"]).await?)
            .map_err(io::Error::other)?
            .trim()
            .to_string();
        if !list("sinks").await?.iter().any(|s| s["name"] == name.as_str()) {
            return Err(io::Error::other("Saída padrão indisponível."));
        }
        Ok(Source {
            id: -2,
            label: String::new(),
            monitor: format!("{name}.monitor"),
        })
    }
    pub fn open(src: &Source, _exclude: bool, group: u32, out: Out) -> Job {
        let mut cmd = Command::new(PAREC);
        if src.id >= 0 {
            cmd.arg(format!("--monitor-stream={}", src.id));
        }
        cmd.arg(format!("--device={}", src.monitor))
            .args([
                "--format=float32le",
                "--rate=48000",
                "--channels=2",
                "--latency-msec=25",
                "--raw",
            ])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .stdout(Stdio::piped())
            .kill_on_drop(true);
        let id = src.id;
        let task = tokio::spawn(async move {
            if let Ok(mut child) = cmd.spawn()
                && let Some(mut pipe) = child.stdout.take()
            {
                let mut buf = vec![0u8; FRAME * 2];
                let mut have = 0;
                while let Ok(n) = pipe.read(&mut buf[have..]).await {
                    if n == 0 {
                        break;
                    }
                    have += n;
                    let whole = have - have % 8;
                    if whole >= FRAME || have == buf.len() {
                        deliver(&out, group, id, &buf[..whole]);
                        buf.copy_within(whole..have, 0);
                        have -= whole;
                    }
                }
                let _ = child.start_kill();
            }
            let _ = out.send(ended(group, id)).await;
        });
        Job(task.abort_handle())
    }
}

#[cfg(windows)]
mod imp {
    use super::*;
    pub use crate::system_audio::{sessions, supported, window};
    use std::sync::{Arc, atomic::AtomicBool};
    pub async fn whole() -> io::Result<Source> {
        Err(io::Error::other("Indisponível"))
    }
    pub fn open(src: &Source, exclude: bool, group: u32, out: Out) -> Job {
        let stop = Arc::new(AtomicBool::new(false));
        let flag = stop.clone();
        let id = src.id;
        // -1 is this app and its child processes, the webview included.
        let pid = if id == -1 { std::process::id() } else { id as u32 };
        std::thread::spawn(move || {
            let _ = crate::system_audio::capture(pid, !exclude, &flag, |data| {
                deliver(&out, group, id, data)
            });
            let _ = out.blocking_send(ended(group, id));
        });
        Job(stop)
    }
}

// macOS: ScreenCaptureKit captures the sound of chosen applications, or of
// everything except Lume. The Screen Recording permission covers it.
#[cfg(target_os = "macos")]
mod imp {
    use super::*;
    use screencapturekit::prelude::*;
    use std::sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    };
    use std::time::Duration;

    pub fn supported() -> bool {
        true
    }
    fn content() -> io::Result<SCShareableContent> {
        SCShareableContent::get().map_err(|e| io::Error::other(e.to_string()))
    }
    #[cfg(lume_macos_audio)]
    fn tap(src: &Source, group: u32, out: &Out, stop: &AtomicBool) -> bool {
        use std::ffi::c_void;
        struct Stream<'a> {
            group: u32,
            id: i64,
            out: &'a Out,
            stop: &'a AtomicBool,
        }
        unsafe extern "C" {
            fn lume_macos_capture(
                pid: u32,
                packet: extern "C" fn(*mut c_void, *const u8, usize) -> bool,
                context: *mut c_void,
            ) -> i32;
        }
        extern "C" fn packet(ctx: *mut c_void, data: *const u8, len: usize) -> bool {
            // SAFETY: synchronous worker callback. A null packet polls cancellation.
            let stream = unsafe { &*ctx.cast::<Stream<'_>>() };
            if stream.stop.load(Ordering::Acquire) || stream.out.is_closed() {
                return false;
            }
            if !data.is_null() && len == FRAME {
                let bytes = unsafe { std::slice::from_raw_parts(data, FRAME) };
                deliver(stream.out, stream.group, stream.id, bytes);
            }
            true
        }
        let mut stream = Stream { group, id: src.id, out, stop };
        // SAFETY: the context lives for the whole blocking call, never on the IO thread.
        unsafe { lume_macos_capture(src.id as u32, packet, std::ptr::from_mut(&mut stream).cast()) == 0 }
    }

    fn own() -> i32 {
        std::process::id() as i32
    }
    pub async fn sessions(_: &str) -> io::Result<Vec<Source>> {
        tokio::task::spawn_blocking(|| {
            let content = content()?;
            let windows = content.windows();
            let mut list: Vec<Source> = content
                .applications()
                .iter()
                .filter(|a| a.process_id() != own() && a.process_id() > 0)
                // Only programs with a window on screen: the rest are services.
                .filter(|a| {
                    windows.iter().any(|w| {
                        w.is_on_screen()
                            && w.owning_application().is_some_and(|o| o.process_id() == a.process_id())
                    })
                })
                .map(|a| Source {
                    id: a.process_id().into(),
                    label: a.application_name(),
                })
                .filter(|s| !s.label.is_empty() && !s.label.to_lowercase().contains("lume"))
                .collect();
            list.sort_by_cached_key(|s| s.label.to_lowercase());
            list.dedup_by_key(|s| s.id);
            Ok(list)
        })
        .await
        .map_err(io::Error::other)?
    }
    /// Everything that plays on the Mac except Lume.
    pub async fn whole() -> io::Result<Source> {
        Ok(Source {
            id: -2,
            label: String::new(),
        })
    }
    /// The program behind the window picked in the capture dialog, found by
    /// its title.
    pub async fn window(label: &str) -> io::Result<Source> {
        let label = label.trim().to_string();
        tokio::task::spawn_blocking(move || {
            let content = content()?;
            let windows = content.windows();
            let missing = || io::Error::other("Escolha o programa em Aplicativos para enviar o som.");
            if label.is_empty() {
                return Err(missing());
            }
            // Do not route another app's sound when a title is ambiguous.
            let mut matched = None;
            for exact in [true, false] {
                for win in windows.iter() {
                    let Some(title) = win.title() else { continue };
                    if title.is_empty() || !(title == label || (!exact && label.contains(&title))) {
                        continue;
                    }
                    let Some(owner) = win.owning_application() else { continue };
                    if matched.as_ref().is_some_and(|(pid, _)| *pid != owner.process_id()) {
                        return Err(missing());
                    }
                    matched = Some((owner.process_id(), owner));
                }
                if matched.is_some() {
                    break;
                }
            }
            let (_, app) = matched.ok_or_else(missing)?;
            if app.process_id() == own() {
                return Err(io::Error::other("Escolha uma janela que não seja o Lume."));
            }
            Ok(Source {
                id: app.process_id().into(),
                label: app.application_name(),
            })
        })
        .await
        .map_err(io::Error::other)?
    }

    struct Sound {
        group: u32,
        id: i64,
        out: Out,
        pending: Mutex<Vec<u8>>,
    }
    impl SCStreamOutputTrait for Sound {
        fn did_output_sample_buffer(&self, sample: CMSampleBuffer, of_type: SCStreamOutputType) {
            if !matches!(of_type, SCStreamOutputType::Audio) {
                return;
            }
            let Ok(list) = sample.audio_buffer_list() else {
                return;
            };
            // Usually one buffer per channel (planar f32); also accept one
            // interleaved stereo buffer.
            let mut pcm = Vec::new();
            match (list.get(0), list.get(1)) {
                (Some(l), Some(r)) => {
                    for (a, b) in l.data().chunks_exact(4).zip(r.data().chunks_exact(4)) {
                        pcm.extend_from_slice(a);
                        pcm.extend_from_slice(b);
                    }
                }
                (Some(b), None) if b.number_channels == 2 => pcm.extend_from_slice(b.data()),
                (Some(b), None) => {
                    for a in b.data().chunks_exact(4) {
                        pcm.extend_from_slice(a);
                        pcm.extend_from_slice(a);
                    }
                }
                _ => return,
            }
            let mut pending = self.pending.lock().unwrap();
            pending.extend_from_slice(&pcm);
            while pending.len() >= FRAME {
                deliver(&self.out, self.group, self.id, &pending[..FRAME]);
                pending.drain(..FRAME);
            }
            if pending.len() > FRAME * 8 {
                pending.clear();
            }
        }
    }

    fn run(src: Source, exclude: bool, group: u32, out: Out, stop: &AtomicBool) -> io::Result<()> {
        let err = |e: SCError| io::Error::other(e.to_string());
        let content = content()?;
        let display = content
            .displays()
            .into_iter()
            .next()
            .ok_or_else(|| io::Error::other("Nenhuma tela."))?;
        let apps = content.applications();
        let me = apps.iter().find(|a| a.process_id() == own());
        let filter = if src.id >= 0 && !exclude {
            let app = apps
                .iter()
                .find(|a| i64::from(a.process_id()) == src.id)
                .ok_or_else(|| io::Error::other("O aplicativo de áudio foi fechado."))?;
            SCContentFilter::create()
                .with_display(&display)
                .with_including_applications(&[app], &[])
                .build()
        } else {
            SCContentFilter::create()
                .with_display(&display)
                .with_excluding_applications(&me.into_iter().collect::<Vec<_>>(), &[])
                .build()
        }
        .map_err(err)?;
        // Video is required by the API; keep it tiny and rare.
        let config = SCStreamConfiguration::new()
            .with_width(2)
            .with_height(2)
            .with_minimum_frame_interval(&CMTime::new(1, 1))
            .with_captures_audio(true)
            .with_excludes_current_process_audio(true)
            .with_sample_rate(48000)
            .with_channel_count(2);
        let failed = Arc::new(AtomicBool::new(false));
        let flag = failed.clone();
        let mut stream = SCStream::new_with_delegate(
            &filter,
            &config,
            ErrorHandler::new(move |_| flag.store(true, Ordering::SeqCst)),
        )
        .map_err(err)?;
        stream
            .add_output_handler(
                Sound {
                    group,
                    id: src.id,
                    out,
                    pending: Mutex::new(Vec::with_capacity(FRAME * 4)),
                },
                SCStreamOutputType::Audio,
            )
            .map_err(err)?;
        stream.start_capture().map_err(err)?;
        while !stop.load(Ordering::SeqCst) && !failed.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = stream.stop_capture();
        Ok(())
    }

    pub fn open(src: &Source, exclude: bool, group: u32, out: Out) -> Job {
        let stop = Arc::new(AtomicBool::new(false));
        let flag = stop.clone();
        let src = src.clone();
        std::thread::spawn(move || {
            let id = src.id;
            // Only tap explicitly selected processes. Full desktop stays on
            // ScreenCaptureKit with the current application's audio excluded.
            #[cfg(lume_macos_audio)]
            let handled = id > 0 && !exclude && tap(&src, group, &out, &flag);
            #[cfg(not(lume_macos_audio))]
            let handled = false;
            if !handled && !flag.load(Ordering::Acquire) {
                let _ = run(src, exclude, group, out.clone(), &flag);
            }
            let _ = out.blocking_send(ended(group, id));
        });
        Job(stop)
    }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
mod imp {
    use super::*;
    pub fn supported() -> bool {
        false
    }
    pub async fn sessions(_: &str) -> io::Result<Vec<Source>> {
        Ok(Vec::new())
    }
    pub async fn window(_: &str) -> io::Result<Source> {
        Err(io::Error::other("Indisponível"))
    }
    pub async fn whole() -> io::Result<Source> {
        Err(io::Error::other("Indisponível"))
    }
    pub fn open(src: &Source, _: bool, group: u32, out: Out) -> Job {
        let id = src.id;
        Job(tokio::spawn(async move {
            let _ = out.send(ended(group, id)).await;
        })
        .abort_handle())
    }
}

pub use imp::{open, sessions, supported, whole, window};
