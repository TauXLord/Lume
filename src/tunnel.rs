use crate::room::secret;
use sha2::{Digest, Sha256};
use std::{
    fs, io,
    path::PathBuf,
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::{Child, Command},
    time::{Instant, sleep, timeout},
};

// Official cloudflared 2026.12.0, checked before launch. Never resolve from PATH.
#[cfg(windows)]
const EXPECTED: &str = "d0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba";
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
const EXPECTED: &str = "95b34a85e06aa1d11e3b62fc305fa41078f33db0774f9c6ef5a298f52b1ba9dc";
#[cfg(all(target_os = "macos", target_arch = "x86_64"))]
const EXPECTED: &str = "0a36e20797f48bf8db09baa95a99a5f1293ebdc027b46ad9bc82b3166e0d791b";
#[cfg(not(any(windows, target_os = "macos")))]
const EXPECTED: &str = "55a73f40dfac9bee4a3bde83d8e8ff9364ba35816c4921adca949dc4fb9ba3ef";

/// The desktop bundle installs the helper as lume-tunnel, next to the
/// executable on Windows and Linux and in Contents/Resources on macOS, where
/// it keeps Cloudflare's own signature. It never collides with a cloudflared
/// package of the system. A development build also accepts cloudflared next
/// to the executable.
fn check_helper() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let folder = exe.parent()?;
    let ext = std::env::consts::EXE_SUFFIX;
    let mut candidates = vec![
        folder.join(format!("lume-tunnel{ext}")),
        folder.join(format!("cloudflared{ext}")),
    ];
    if cfg!(target_os = "macos") {
        candidates.insert(0, folder.join("../Resources/lume-tunnel"));
    }
    candidates.into_iter().find_map(|path| {
        let mut digest = Sha256::new();
        io::copy(&mut fs::File::open(&path).ok()?, &mut digest).ok()?;
        (format!("{:x}", digest.finalize()) == EXPECTED).then_some(path)
    })
}
struct Config(PathBuf);
impl Drop for Config {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

/// Stops the helper synchronously, also when the async runtime is shutting down.
#[derive(Clone)]
pub struct Killer(Arc<Mutex<Child>>);
impl Killer {
    pub fn kill(&self) {
        let _ = self.0.lock().unwrap().start_kill();
    }
}

pub struct Tunnel {
    child: Arc<Mutex<Child>>,
    _config: Config,
    #[cfg(windows)]
    _job: Job,
}
impl Tunnel {
    pub fn killer(&self) -> Killer {
        Killer(self.child.clone())
    }
    pub async fn exited(&self) {
        loop {
            if !matches!(self.child.lock().unwrap().try_wait(), Ok(None)) {
                return;
            }
            sleep(Duration::from_millis(500)).await;
        }
    }
}
impl Drop for Tunnel {
    fn drop(&mut self) {
        self.killer().kill();
    }
}

#[cfg(windows)]
struct Job(usize);
#[cfg(windows)]
impl Job {
    fn new(child: &Child) -> Option<Self> {
        use windows_sys::Win32::System::JobObjects::*;
        // The job owns only the verified helper. Even a closed console must stop it.
        unsafe {
            let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if handle.is_null() {
                return None;
            }
            let job = Self(handle as usize);
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                std::mem::size_of_val(&limits) as u32,
            ) == 0
                || AssignProcessToJobObject(handle, child.raw_handle()?) == 0
            {
                return None;
            }
            Some(job)
        }
    }
}
#[cfg(windows)]
impl Drop for Job {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.0 as _);
        }
    }
}

fn extract_url(line: &str) -> Option<String> {
    let part = line.split_once("https://")?.1;
    let (prefix, rest) = part.split_once(".trycloudflare.com")?;
    if prefix.is_empty()
        || prefix.len() > 63
        || !prefix
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        || rest.starts_with(['.', ':', '@'])
    {
        return None;
    }
    Some(format!("https://{prefix}.trycloudflare.com"))
}

const FAILED: &str = "O túnel não conectou. Verifique sua internet ou teste a sala localmente.";
const LIMITED: &str = "A Cloudflare recusou criar outro link agora porque houve muitas tentativas seguidas. Espere um ou dois minutos e tente de novo, ou use a rede local.";
const OFFLINE: &str = "Sem acesso ao serviço de links da Cloudflare. Verifique sua internet, o firewall ou o antivírus e tente de novo.";

#[derive(Debug, PartialEq)]
enum Failure {
    /// Cloudflare refused a new quick tunnel, usually after many in a row.
    Limited,
    /// The request for a quick tunnel never reached Cloudflare.
    Offline,
    /// The helper ended or did not register in time; another try may work.
    Other,
}

/// Reads the helper's own error lines, which it prints without a level.
fn classify(line: &str) -> Option<Failure> {
    let lower = line.to_ascii_lowercase();
    if lower.contains("too many requests")
        || (lower.contains("quick tunnel") && lower.contains("429"))
        || lower.contains("error code: 1015")
        || lower.contains("unmarshal quick tunnel")
    {
        Some(Failure::Limited)
    } else if lower.contains("failed to request quick tunnel") {
        Some(Failure::Offline)
    } else {
        None
    }
}

/// Stops helpers left by a Lume that ended without closing them, for example
/// after a crash or a forced shutdown. Only processes of the verified helper
/// file whose parent is gone, or is not Lume, are touched.
fn reap(helper: &std::path::Path) {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, UpdateKind};
    let Ok(mut sys) = sysinfo::System::new() else {
        return;
    };
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing()
            .with_exe(UpdateKind::Always)
            .without_tasks(),
    );
    let Ok(target) = fs::canonicalize(helper) else {
        return;
    };
    for p in sys.processes().values() {
        let ours = p
            .exe()
            .and_then(|e| fs::canonicalize(e).ok())
            .is_some_and(|e| e == target);
        let orphan = p
            .parent()
            .and_then(|pid| sys.process(pid))
            .is_none_or(|parent| {
                !parent
                    .name()
                    .to_string_lossy()
                    .to_ascii_lowercase()
                    .contains("lume")
            });
        if ours && orphan {
            p.kill();
        }
    }
}

pub async fn start(port: u16) -> Result<(String, Tunnel), &'static str> {
    let path = tokio::task::spawn_blocking(|| {
        let path = check_helper()?;
        reap(&path);
        Some(path)
    })
    .await
    .ok()
    .flatten()
    .ok_or(
        "Componente de conexão ausente ou modificado. Extraia o pacote completo do Lume novamente.",
    )?;
    // The page waits 50 s. The first try uses the helper's default transport;
    // a second one forces HTTP/2 for networks that block QUIC.
    let deadline = Instant::now() + Duration::from_secs(44);
    for (protocol, budget) in [(None, 24), (Some("http2"), 44)] {
        let left = deadline.saturating_duration_since(Instant::now());
        if left < Duration::from_secs(6) {
            break;
        }
        match attempt(&path, port, protocol, left.min(Duration::from_secs(budget))).await {
            Ok(found) => return Ok(found),
            Err(Failure::Limited) => return Err(LIMITED),
            Err(Failure::Offline) => return Err(OFFLINE),
            Err(Failure::Other) => {}
        }
    }
    Err(FAILED)
}

async fn attempt(
    path: &std::path::Path,
    port: u16,
    protocol: Option<&str>,
    limit: Duration,
) -> Result<(String, Tunnel), Failure> {
    let runtime = crate::default_data_dir()
        .map(|root| root.join("runtime"))
        .filter(|p| fs::create_dir_all(p).is_ok())
        .unwrap_or_else(std::env::temp_dir);
    let file = runtime.join(format!("lume-{}.yml", secret()));
    let mut f = fs::File::create_new(&file).map_err(|_| Failure::Other)?;
    let cfg = Config(file);
    std::io::Write::write_all(&mut f, b"{}\n").map_err(|_| Failure::Other)?;
    drop(f);
    let mut cmd = Command::new(path);
    cmd.arg("tunnel").arg("--config").arg(&cfg.0).args([
        "--no-autoupdate",
        "--metrics",
        "127.0.0.1:0",
    ]);
    if let Some(protocol) = protocol {
        cmd.args(["--protocol", protocol]);
    }
    cmd.args(["--url", &format!("http://127.0.0.1:{port}")])
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stderr(Stdio::piped())
        .stdout(Stdio::null());
    for (k, _) in std::env::vars_os() {
        let name = k.to_string_lossy().to_uppercase();
        if name.starts_with("TUNNEL_")
            || name.starts_with("CLOUDFLARED_")
            || name.starts_with("LUME_")
        {
            cmd.env_remove(k);
        }
    }
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let mut child = cmd.spawn().map_err(|_| Failure::Other)?;
    #[cfg(windows)]
    let job = Job::new(&child).ok_or(Failure::Other)?;
    let mut lines = BufReader::new(child.stderr.take().ok_or(Failure::Other)?).lines();
    let tunnel = Tunnel {
        child: Arc::new(Mutex::new(child)),
        _config: cfg,
        #[cfg(windows)]
        _job: job,
    };
    let mut failure = Failure::Other;
    let origin = timeout(limit, async {
        let mut url = None;
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(found) = extract_url(&line) {
                url = Some(found)
            }
            if line.contains("Registered tunnel connection") && url.is_some() {
                return url;
            }
            if let Some(f) = classify(&line) {
                failure = f;
            }
        }
        None
    })
    .await
    .ok()
    .flatten();
    let Some(origin) = origin else {
        // Dropping the tunnel stops this try's helper.
        return Err(failure);
    };
    tokio::spawn(async move { while let Ok(Some(_)) = lines.next_line().await {} });
    Ok((origin, tunnel))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cloudflare_only() {
        assert_eq!(
            extract_url("INF | https://a-b-c-d.trycloudflare.com |").as_deref(),
            Some("https://a-b-c-d.trycloudflare.com")
        );
        assert!(extract_url("https://app.trycloudflare.com.bad").is_none());
        assert!(extract_url("https://example.com").is_none());
    }
    #[test]
    fn helper_errors() {
        assert_eq!(
            classify(
                "failed to unmarshal quick Tunnel: invalid character 'e' looking for beginning of value"
            ),
            Some(Failure::Limited)
        );
        assert_eq!(
            classify("ERR status 429 Too Many Requests"),
            Some(Failure::Limited)
        );
        assert_eq!(
            classify(
                r#"failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel": dial tcp: no such host"#
            ),
            Some(Failure::Offline)
        );
        assert_eq!(
            classify("INF Requesting new quick Tunnel on trycloudflare.com..."),
            None
        );
    }
}
