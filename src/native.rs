// Native bridge for the host page. It replaces the Electron preload: the page
// that holds the private host key talks to this core over a WebSocket on the
// loopback. Every operation is checked here, never trusted from the page.
use crate::{
    capture::{self, Job, Source},
    relay,
    room::{matches, secret},
    server::{Endpoint, Shell, closed},
};
use axum::{
    extract::{
        Path, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs, io,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    sync::{Semaphore, mpsc},
    time::timeout,
};

const PREFS: &str = "ajustes-v2.json";
const PREFS_MAX: usize = 130_000;

pub struct Bridge {
    shell: Arc<dyn Shell>,
    data: Option<PathBuf>,
    relays: Mutex<Vec<(String, relay::Target)>>,
    slots: Arc<Semaphore>,
    relay_slots: Arc<Semaphore>,
    system: Mutex<Option<sysinfo::System>>,
    activity: Mutex<std::collections::BTreeMap<String, Activity>>,
    http: reqwest::Client,
}
impl Bridge {
    pub fn new(shell: Arc<dyn Shell>, data: Option<PathBuf>) -> Self {
        // HTTPS for the account directory uses the same ring provider as LAN.
        #[allow(deprecated)]
        let _ = tokio_rustls::rustls::crypto::ring::default_provider().install_default();
        Self {
            shell,
            data,
            relays: Mutex::new(Vec::new()),
            slots: Arc::new(Semaphore::new(2)),
            relay_slots: Arc::new(Semaphore::new(4)),
            system: Mutex::new(sysinfo::System::new().ok()),
            activity: Mutex::default(),
            http: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(12))
                .user_agent(concat!("Lume/", env!("CARGO_PKG_VERSION")))
                .build()
                .expect("Cliente HTTPS"),
        }
    }
}

/// The folder the Electron releases used, so preferences carry over.
pub fn default_data_dir() -> Option<PathBuf> {
    let env = |k| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    let base = if cfg!(windows) {
        env("APPDATA")?
    } else if cfg!(target_os = "macos") {
        env("HOME")?.join("Library/Application Support")
    } else {
        env("XDG_CONFIG_HOME").or_else(|| Some(env("HOME")?.join(".config")))?
    };
    Some(base.join("Lume"))
}

fn same_origin(e: &Endpoint, headers: &HeaderMap) -> bool {
    e.admin
        && headers
            .get(header::ORIGIN)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|o| o == e.server.host_origin)
}

pub async fn upgrade(State(e): State<Endpoint>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let Some(bridge) = &e.server.bridge else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !same_origin(&e, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Ok(slot) = bridge.slots.clone().try_acquire_owned() else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    ws.max_message_size(262_144)
        .on_upgrade(move |sock| async move {
            let _slot = slot;
            session(e, sock).await
        })
}

pub async fn relay(
    State(e): State<Endpoint>,
    Path(id): Path<String>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    let Some(bridge) = &e.server.bridge else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let target = bridge
        .relays
        .lock()
        .unwrap()
        .iter()
        .find(|(k, _)| matches(k, &id))
        .map(|(_, t)| t.clone());
    let Some(target) = target.filter(|_| same_origin(&e, &headers)) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Ok(slot) = bridge.relay_slots.clone().try_acquire_owned() else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    let stop = e.server.state.subscribe();
    ws.max_message_size(32768)
        .max_frame_size(32768)
        .on_upgrade(move |sock| async move {
            let _slot = slot;
            relay::bridge(sock, target, stop).await
        })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    id: u32,
    op: String,
    #[serde(default)]
    args: Value,
}

// Two authenticated views can coexist, e.g. a Mac window and its browser
// fallback. Neither may clear the other view's call guard or capture priority.
#[derive(Clone, Copy, Default, PartialEq)]
struct Activity {
    call: bool,
    screen: bool,
    sound: bool,
    mic: bool,
    camera: bool,
}
impl Activity {
    fn combine<'a>(pages: impl Iterator<Item = &'a Self>) -> Self {
        pages.fold(Self::default(), |a, b| Self {
            call: a.call || b.call,
            screen: a.screen || b.screen,
            sound: a.sound || b.sound,
            mic: a.mic || b.mic,
            camera: a.camera || b.camera,
        })
    }

    fn busy(self) -> bool {
        self.call || self.screen || self.mic || self.camera
    }
}

struct Conn<'a> {
    discord: crate::discord::Publisher,
    bridge: &'a Bridge,
    page: String,
    playing: Vec<Source>,
    // Mix groups. Two at most: the current one and the next while swapping.
    jobs: std::collections::BTreeMap<u32, Vec<Job>>,
    next: u32,
}
impl Conn<'_> {
    fn update(&self, change: impl FnOnce(&mut Activity)) {
        let mut pages = self.bridge.activity.lock().unwrap();
        let before = Activity::combine(pages.values());
        let mut current = pages.get(&self.page).copied().unwrap_or_default();
        change(&mut current);
        if current.busy() {
            pages.insert(self.page.clone(), current);
        } else {
            pages.remove(&self.page);
        }
        let after = Activity::combine(pages.values());
        if after == before {
            return;
        }
        self.bridge.shell.in_call(after.busy());
        if after.screen != before.screen {
            crate::boost::set(after.screen);
        }
        let screen = if after.sound {
            " • TELA COM ÁUDIO"
        } else if after.screen {
            " • TELA SEM ÁUDIO"
        } else {
            ""
        };
        let mic = if after.mic { " • MICROFONE LIGADO" } else { "" };
        let camera = if after.camera { " • CÂMERA LIGADA" } else { "" };
        self.bridge.shell.indicator(&format!("Lume{screen}{mic}{camera}"));
    }
}
impl Drop for Conn<'_> {
    fn drop(&mut self) {
        self.update(|page| *page = Activity::default());
    }
}

/// Shared account server, set with LUME_DIRECTORY. HTTPS origin only.
fn directory() -> Option<String> {
    let raw = std::env::var("LUME_DIRECTORY").ok()?;
    let url = reqwest::Url::parse(&raw).ok()?;
    let origin = url.origin().ascii_serialization();
    (url.scheme() == "https" && raw.trim_end_matches('/') == origin).then_some(origin)
}

fn platform() -> &'static str {
    if cfg!(windows) {
        "win32"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else {
        "linux"
    }
}

async fn session(e: Endpoint, mut ws: WebSocket) {
    let server = e.server;
    let Some(bridge) = server.bridge.as_ref() else { return };
    let Ok(Some(Ok(Message::Text(first)))) = timeout(Duration::from_secs(8), ws.recv()).await else {
        return;
    };
    let key = serde_json::from_str::<Value>(&first)
        .ok()
        .and_then(|v| v["key"].as_str().map(str::to_owned))
        .unwrap_or_default();
    if !matches(&server.key, &key) {
        let _ = ws.send(Message::Close(None)).await;
        return;
    }
    let ready = json!({
        "t": "ready",
        "platform": platform(),
        "shell": bridge.shell.kind(),
        "processAudio": capture::supported(),
        "restart": bridge.shell.restartable(),
        "prefs": bridge.data.is_some(),
        "version": env!("CARGO_PKG_VERSION"),
        "features": bridge.shell.features(),
        "discordId": crate::discord::default_id(),
        "directory": directory().unwrap_or_default(),
    });
    if ws.send(Message::Text(ready.to_string().into())).await.is_err() {
        return;
    }
    let (out, mut feed) = mpsc::channel::<Message>(48);
    let mut conn = Conn {
        discord: crate::discord::Publisher::new(),
        bridge,
        page: secret(),
        playing: Vec::new(),
        jobs: Default::default(),
        next: 0,
    };
    let mut stop = server.state.subscribe();
    let mut events = bridge.shell.events();
    loop {
        let msg = tokio::select! {
            m = ws.recv() => m,
            Some(event) = async {
                match events.as_mut() {
                    Some(rx) => loop {
                        match rx.recv().await {
                            Ok(v) => break Some(v),
                            Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                            Err(_) => break None,
                        }
                    },
                    None => std::future::pending().await,
                }
            } => {
                let text = json!({"t": "event", "event": event}).to_string();
                if !matches!(timeout(Duration::from_secs(5), ws.send(Message::Text(text.into()))).await, Ok(Ok(()))) { break }
                continue;
            }
            Some(m) = feed.recv() => {
                if !matches!(timeout(Duration::from_secs(5), ws.send(m)).await, Ok(Ok(()))) { break }
                continue;
            }
            _ = closed(&mut stop) => break,
        };
        let Some(Ok(Message::Text(text))) = msg else {
            if matches!(msg, Some(Ok(Message::Ping(_) | Message::Pong(_)))) {
                continue;
            }
            break;
        };
        let Ok(req) = serde_json::from_str::<Request>(&text) else { break };
        let result = handle(bridge, &server.host_origin, &mut conn, &out, &req.op, req.args).await;
        let reply = match result {
            Ok(value) => json!({"id": req.id, "ok": true, "value": value}),
            Err(error) => json!({"id": req.id, "ok": false, "error": error}),
        };
        if ws.send(Message::Text(reply.to_string().into())).await.is_err() {
            break;
        }
    }
    drop(conn);
    let _ = timeout(Duration::from_millis(200), ws.send(Message::Close(None))).await;
}

type Reply = Result<Value, String>;

async fn handle(
    bridge: &Bridge,
    origin: &str,
    conn: &mut Conn<'_>,
    out: &capture::Out,
    op: &str,
    args: Value,
) -> Reply {
    match op {
        "discord" => conn.discord.submit(args),
        "discordStatus" => Ok(conn.discord.status()),
        "load" => Ok(load(bridge)),
        "save" => save(bridge, &args),
        "interfaces" => Ok(json!(interfaces())),
        "sessions" => {
            conn.playing = capture::sessions(bridge.shell.kind())
                .await
                .map_err(|_| "Não foi possível consultar as fontes de áudio.")?;
            Ok(conn
                .playing
                .iter()
                .map(|s| json!({"id": s.id, "label": s.label}))
                .collect())
        }
        "audio" => audio(bridge, conn, out, &args).await.map(|g| json!(g)),
        "stop" => {
            conn.jobs.clear();
            Ok(Value::Null)
        }
        "stopMix" => {
            if let Some(g) = args["group"].as_u64() {
                conn.jobs.remove(&(g as u32));
            }
            Ok(Value::Null)
        }
        "inCall" if bridge.shell.features().contains(&"updates") => {
            conn.update(|page| page.call = args["active"] != false);
            Ok(Value::Null)
        }
        "indicator" => {
            conn.update(|page| {
                page.sound = args["screen"] == "sound";
                page.screen = page.sound || args["screen"] == true;
                page.mic = args["mic"] == true;
                page.camera = args["camera"] == true;
            });
            Ok(Value::Null)
        }
        "metrics" => Ok(metrics(bridge)),
        "remote" => remote(bridge, args).await,
        op if bridge.shell.features().iter().any(|f| owns(f, op)) => {
            bridge.shell.call(op, args).await
        }
        "restart" if bridge.shell.restartable() => {
            conn.jobs.clear();
            bridge.shell.restart();
            Ok(Value::Null)
        }
        "relay" => {
            let target = relay::parse(
                args["origin"].as_str().unwrap_or(""),
                args["pin"].as_str().unwrap_or(""),
            )
            .ok_or("Identidade local inválida.")?;
            let id = secret();
            let mut list = bridge.relays.lock().unwrap();
            if list.len() >= 8 {
                list.remove(0);
            }
            list.push((id.clone(), target));
            Ok(json!(format!("{origin}/relay/{id}")))
        }
        _ => Err("Operação indisponível.".into()),
    }
}

fn load(bridge: &Bridge) -> Value {
    let Some(dir) = &bridge.data else { return json!({}) };
    let file = dir.join(PREFS);
    fs::metadata(&file)
        .ok()
        .filter(|m| m.len() < 131_072)
        .and_then(|_| fs::read(&file).ok())
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}

fn save(bridge: &Bridge, value: &Value) -> Reply {
    let dir = bridge.data.as_ref().ok_or("Preferências indisponíveis.")?;
    let data = serde_json::to_vec(value).map_err(|_| "Preferências inválidas.")?;
    if !value.is_object() || data.len() > PREFS_MAX {
        return Err("Preferências muito grandes.".into());
    }
    let write = || -> io::Result<()> {
        fs::create_dir_all(dir)?;
        let tmp = dir.join(format!("{PREFS}.{}", secret()));
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
        let result = io::Write::write_all(&mut opts.open(&tmp)?, &data)
            .and_then(|_| fs::rename(&tmp, dir.join(PREFS)));
        if result.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        result
    };
    write().map(|_| Value::Null).map_err(|_| "Não foi possível salvar.".into())
}

/// Private IPv4 addresses of this computer, for LAN rooms.
fn interfaces() -> Vec<String> {
    let mut list: Vec<String> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| match i.ip() {
            std::net::IpAddr::V4(ip) if ip.is_private() && !i.is_loopback() => Some(ip.to_string()),
            _ => None,
        })
        .collect();
    list.dedup();
    list
}

/// Which page operations belong to each shell feature.
fn owns(feature: &str, op: &str) -> bool {
    match feature {
        "browserCapture" => op == "browserCapture",
        "dataFolder" => op == "openData",
        "vault" => op == "vault",
        "updates" => matches!(op, "check" | "download" | "install"),
        "join" => op == "pending",
        _ => false,
    }
}

/// Process figures for the technical panel: this process and its children,
/// which include the WebView on Windows.
fn metrics(bridge: &Bridge) -> Value {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate};
    let mut lock = bridge.system.lock().unwrap();
    let Some(sys) = lock.as_mut() else {
        return json!({"os": platform(), "version": env!("CARGO_PKG_VERSION")});
    };
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_cpu().with_memory().without_tasks(),
    );
    let me = Pid::from_u32(std::process::id());
    let mut family = vec![me];
    let mut i = 0;
    while i < family.len() && family.len() < 256 {
        let parent = family[i];
        family.extend(
            sys.processes()
                .iter()
                .filter(|(_, p)| p.parent() == Some(parent))
                .map(|(pid, _)| *pid),
        );
        i += 1;
    }
    let (cpu, memory) = family
        .iter()
        .filter_map(|pid| sys.process(*pid))
        .fold((0f32, 0u64), |(c, m), p| (c + p.cpu_usage(), m + p.memory()));
    let uptime = sys.process(me).map_or(0, |p| p.run_time());
    json!({
        "os": platform(),
        "arch": std::env::consts::ARCH,
        "version": env!("CARGO_PKG_VERSION"),
        "uptime": uptime,
        "cpuPercent": (cpu * 10.).round() / 10.,
        "workingSetMiB": memory / 1_048_576,
        "processes": family.len(),
        "runtime": format!("Rust • {}", bridge.shell.kind()),
        "audioEngine": "Rust/WASM",
    })
}

/// Account requests for a shared directory. The page never talks to it
/// directly: the core only posts JSON to /account on the configured origin.
async fn remote(bridge: &Bridge, args: Value) -> Reply {
    let origin = directory().ok_or("Diretório HTTPS indisponível.")?;
    if !args.is_object() || args.to_string().len() > 32768 {
        return Err("Pedido inválido.".into());
    }
    let res = bridge
        .http
        .post(format!("{origin}/account"))
        .json(&args)
        .send()
        .await
        .map_err(|_| "Diretório indisponível.")?;
    if !res.status().is_success() {
        return Err("Diretório indisponível.".into());
    }
    let body = res.bytes().await.map_err(|_| "Diretório indisponível.")?;
    if body.len() > 1_048_576 {
        return Err("Resposta grande demais.".into());
    }
    serde_json::from_slice(&body).map_err(|_| "Resposta inválida.".into())
}

async fn audio(bridge: &Bridge, conn: &mut Conn<'_>, out: &capture::Out, args: &Value) -> Result<u32, String> {
    if conn.jobs.len() >= 2 {
        return Err("Encerre a troca de fonte em andamento.".into());
    }
    let mode = args["mode"].as_str().unwrap_or("");
    if mode == "window" {
        // The sound of the window picked in the system dialog, with every
        // process the window's program started.
        if !capture::supported() {
            return Err("Áudio de aplicativos indisponível neste sistema.".into());
        }
        let label = args["window"].as_str().unwrap_or("");
        if label.is_empty() || label.len() > 600 {
            return Err("Janela não identificada.".into());
        }
        let source = capture::window(label).await.map_err(|e| e.to_string())?;
        conn.next = conn.next.wrapping_add(1).max(1);
        let group = conn.next;
        conn.jobs
            .insert(group, vec![capture::open(&source, false, group, out.clone())]);
        return Ok(group);
    }
    let ids: Vec<i64> = args["ids"]
        .as_array()
        .map(|a| a.iter().filter_map(Value::as_i64).collect())
        .unwrap_or_default();
    let count = args["ids"].as_array().map_or(0, Vec::len);
    let mut unique = ids.clone();
    unique.sort();
    unique.dedup();
    if ids.is_empty() || ids.len() > 16 || ids.len() != count || unique.len() != ids.len() {
        return Err("Selecione de uma a dezesseis fontes de áudio.".into());
    }
    if !capture::supported() {
        return Err("Áudio de aplicativos indisponível neste sistema.".into());
    }
    let exclude = match mode {
        "mix" => false,
        "exclude" if cfg!(windows) && ids.len() == 1 => true,
        _ => return Err("Modo de áudio indisponível.".into()),
    };
    let sources: Vec<Source> = if cfg!(any(target_os = "linux", target_os = "macos")) && ids == [-2] {
        vec![capture::whole().await.map_err(|e| e.to_string())?]
    } else {
        // Confirm each choice against the system right now: same id, same label.
        let now = capture::sessions(bridge.shell.kind())
            .await
            .map_err(|_| "Não foi possível consultar as fontes de áudio.")?;
        let mut picked = Vec::new();
        for &id in &ids {
            if id == -1 && exclude {
                picked.push(Source::this_app());
                continue;
            }
            let found = conn
                .playing
                .iter()
                .find(|p| p.id == id)
                .and_then(|c| now.iter().find(|x| x.id == c.id && x.label == c.label))
                .ok_or("O aplicativo de áudio foi fechado.")?;
            picked.push(found.clone());
        }
        picked
    };
    conn.next = conn.next.wrapping_add(1).max(1);
    let group = conn.next;
    let jobs = sources
        .iter()
        .map(|s| capture::open(s, exclude, group, out.clone()))
        .collect();
    conn.jobs.insert(group, jobs);
    Ok(group)
}

#[cfg(test)]
mod tests {
    use super::Activity;

    #[test]
    fn second_view_cannot_clear_a_call_or_share() {
        let call = Activity { call: true, ..Activity::default() };
        let sharing = Activity { screen: true, sound: true, ..Activity::default() };
        let idle = Activity::default();
        let both = Activity::combine([&call, &sharing].into_iter());
        assert!(both.call && both.screen && both.sound);
        assert!(Activity::combine([&idle, &sharing].into_iter()).busy());
        assert!(Activity::combine([&idle, &call].into_iter()).busy());
        assert!(!Activity::combine([&idle].into_iter()).busy());
    }
}
