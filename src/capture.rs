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
#[cfg(not(windows))]
type Stop = tokio::task::AbortHandle;
#[cfg(windows)]
type Stop = std::sync::Arc<std::sync::atomic::AtomicBool>;
impl Drop for Job {
    fn drop(&mut self) {
        #[cfg(not(windows))]
        self.0.abort();
        #[cfg(windows)]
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

#[cfg(not(any(windows, target_os = "linux")))]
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
