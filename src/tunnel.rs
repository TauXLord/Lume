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
    time::{sleep, timeout},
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

pub async fn start(port: u16) -> Result<(String, Tunnel), &'static str> {
    const FAILED: &str = "O túnel não conectou. Verifique sua internet ou teste a sala localmente.";
    let path=tokio::task::spawn_blocking(check_helper).await.ok().flatten().ok_or(
        "Componente de conexão ausente ou modificado. Extraia o pacote completo do Lume novamente.")?;
    let file = std::env::temp_dir().join(format!("lume-{}.yml", secret()));
    let mut f = fs::File::create_new(&file).map_err(|_| FAILED)?;
    let cfg = Config(file);
    std::io::Write::write_all(&mut f, b"{}\n").map_err(|_| FAILED)?;
    drop(f);
    let mut cmd = Command::new(path);
    cmd.arg("tunnel")
        .arg("--config")
        .arg(&cfg.0)
        .args([
            "--no-autoupdate",
            "--metrics",
            "127.0.0.1:0",
            "--url",
            &format!("http://127.0.0.1:{port}"),
        ])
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
    let mut child = cmd
        .spawn()
        .map_err(|_| "Não foi possível iniciar o cloudflared. Verifique a instalação.")?;
    #[cfg(windows)]
    let job = Job::new(&child).ok_or(FAILED)?;
    let mut lines = BufReader::new(child.stderr.take().ok_or(FAILED)?).lines();
    let tunnel = Tunnel {
        child: Arc::new(Mutex::new(child)),
        _config: cfg,
        #[cfg(windows)]
        _job: job,
    };
    let origin = timeout(Duration::from_secs(38), async {
        let mut url = None;
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(found) = extract_url(&line) {
                url = Some(found)
            }
            if line.contains("Registered tunnel connection") && url.is_some() {
                return url;
            }
        }
        None
    })
    .await
    .ok()
    .flatten()
    .ok_or(FAILED)?;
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
}
