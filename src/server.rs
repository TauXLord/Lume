use axum::{
    Router,
    extract::{
        State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use crate::{
    accounts, lan, native,
    room::{Event, Room, clean_name, matches, secret},
    tunnel,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::{
    net::TcpListener,
    sync::{Semaphore, mpsc, watch},
    time::{interval, sleep, timeout},
};

/// What hosts the interface: the app's own window or a web browser.
pub trait Shell: Send + Sync + 'static {
    /// "window" inside the desktop app, "browser" when a browser shows the page.
    fn kind(&self) -> &'static str;
    /// Capture indicator, already formatted as a window title.
    fn indicator(&self, _title: &str) {}
    /// Block updates while any connected page is in a call.
    fn in_call(&self, _active: bool) {}
    /// True when the shell can replace the core with a fresh one.
    fn restartable(&self) -> bool {
        false
    }
    /// The page asked for a new room. The shell replaces this core.
    fn restart(&self) {}
    /// Extra operations this shell offers to the host page, such as
    /// "vault", "updates" and "join". The page only sees what is listed.
    fn features(&self) -> &'static [&'static str] {
        &[]
    }
    /// Runs one of the operations named in [`Shell::features`].
    fn call(&self, _op: &str, _args: Value) -> ShellReply {
        Box::pin(std::future::ready(Err("Operação indisponível.".into())))
    }
    /// Messages for the host page: update progress, invitations from links.
    fn events(&self) -> Option<tokio::sync::broadcast::Receiver<Value>> {
        None
    }
}

pub type ShellReply =
    std::pin::Pin<Box<dyn std::future::Future<Output = Result<Value, String>> + Send>>;

pub struct Options {
    /// Room capacity. Use [`capacity_from_env`] for the default.
    pub capacity: usize,
    /// Enables the native bridge for the host page. None keeps a plain web core.
    pub shell: Option<Arc<dyn Shell>>,
    /// Folder of ajustes-v2.json. None keeps preferences in the browser.
    pub data_dir: Option<PathBuf>,
}

pub fn capacity_from_env() -> usize {
    std::env::var("LUME_CAPACITY")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(24usize)
        .clamp(2, 128)
}

// Core state: RUNNING serves everything. HALTED closes the guest side after a
// room ended; the host page can still ask for a new room. CLOSED stops all.
const RUNNING: u8 = 0;
const HALTED: u8 = 1;
const CLOSED: u8 = 2;

pub(crate) async fn halted(rx: &mut watch::Receiver<u8>) {
    let _ = rx.wait_for(|s| *s >= HALTED).await;
}
pub(crate) async fn closed(rx: &mut watch::Receiver<u8>) {
    let _ = rx.wait_for(|s| *s >= CLOSED).await;
}

pub(crate) struct Server {
    pub(crate) key: String,
    pub(crate) host_origin: String,
    guest_port: u16,
    active: AtomicBool,
    room: Mutex<Option<Room>>,
    pub(crate) state: watch::Sender<u8>,
    limit: usize,
    helpers: Mutex<Vec<tunnel::Killer>>,
    pub(crate) bridge: Option<native::Bridge>,
    pub(crate) directory: accounts::Directory,
}
impl Server {
    fn set(&self, level: u8) {
        self.state.send_if_modified(|s| {
            let change = *s < level;
            if change {
                *s = level
            }
            change
        });
        // Dropping the room closes every member mailbox, so each session ends
        // after its queued messages are sent.
        self.room.lock().unwrap().take();
        for k in self.helpers.lock().unwrap().drain(..) {
            k.kill()
        }
    }
}
#[derive(Clone)]
pub(crate) struct Endpoint {
    pub(crate) server: Arc<Server>,
    pub(crate) admin: bool,
    slots: Arc<Semaphore>,
}

/// One running core: a host port on the loopback and a guest port.
pub struct Core {
    server: Arc<Server>,
    url: String,
}
impl Core {
    /// Private host address. Never show it to other people.
    pub fn url(&self) -> &str {
        &self.url
    }
    pub fn origin(&self) -> &str {
        &self.server.host_origin
    }
    /// True after the host opened a room on this core.
    pub fn active(&self) -> bool {
        self.server.active.load(Ordering::SeqCst)
    }
    /// Resolves once the room ended or the core was closed.
    pub async fn finished(&self) {
        halted(&mut self.server.state.subscribe()).await
    }
    /// Stops listeners, sessions and helper processes. Safe to call twice.
    pub fn close(&self) {
        self.server.set(CLOSED)
    }
}
impl Drop for Core {
    fn drop(&mut self) {
        self.close()
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Hello {
    name: String,
    key: String,
    #[serde(default)]
    uid: String,
    #[serde(default)]
    proof: String,
    #[serde(default)]
    friends: Vec<String>,
    #[serde(default)]
    blocked: Vec<String>,
    #[serde(default)]
    online: bool,
    #[serde(default)]
    lan: Option<std::net::Ipv4Addr>,
    #[serde(default)]
    resume: Option<String>,
    #[serde(default)]
    id: u32,
}

fn origin_for(e: &Endpoint) -> Option<String> {
    if e.admin {
        return Some(e.server.host_origin.clone());
    }
    e.server
        .room
        .lock()
        .unwrap()
        .as_ref()
        .map(|r| r.origin.clone())
}

async fn guard(State(e): State<Endpoint>, req: axum::extract::Request, next: Next) -> Response {
    let Some(origin) = origin_for(&e) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let host = origin.split_once("://").unwrap().1;
    if req
        .headers()
        .get(header::HOST)
        .and_then(|x| x.to_str().ok())
        != Some(host)
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    for (name, value) in [
        ("cache-control", "no-store"),
        ("referrer-policy", "no-referrer"),
        ("x-frame-options", "DENY"),
        ("x-content-type-options", "nosniff"),
        (
            "permissions-policy",
            "camera=(self), microphone=(self), display-capture=(self), geolocation=()",
        ),
        ("cross-origin-resource-policy", "same-origin"),
    ] {
        h.insert(name, HeaderValue::from_static(value));
    }
    let ws = origin.replacen("http", "ws", 1);
    let extra = if e.admin {
        " wss: ws://127.0.0.1:*"
    } else {
        ""
    };
    let csp = format!(
        "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; font-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' {ws}{extra}; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    );
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_str(&csp).unwrap(),
    );
    res
}
async fn upgrade(State(e): State<Endpoint>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let wanted = origin_for(&e);
    let origin = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok());
    let client = !e.admin
        && origin.is_some_and(|s| {
            // The mobile client loads its own copy of the page.
            matches!(s, "https://localhost" | "capacitor://localhost")
                || s.strip_prefix("http://127.0.0.1:")
                    .and_then(|p| p.parse::<u16>().ok())
                    .is_some_and(|p| p >= 1024)
        });
    if wanted.is_none() || (origin != wanted.as_deref() && !client) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Ok(slot) = e.slots.clone().try_acquire_owned() else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    ws.max_message_size(32768)
        .max_frame_size(32768)
        .on_upgrade(move |sock| async move {
            let _slot = slot;
            session(e, sock).await;
        })
}
async fn public_frame(
    State(e): State<Endpoint>,
    axum::extract::Path(name): axum::extract::Path<String>,
) -> Response {
    if !e.admin && let Some(key) = name.strip_suffix(".jpg")
        && key.len()==48
        && let Some(bytes) = e.server.room.lock().unwrap().as_ref().and_then(|r| r.public_frame(key))
    {
        return ([(header::CONTENT_TYPE, "image/jpeg")], bytes).into_response();
    }
    StatusCode::NOT_FOUND.into_response()
}
fn routes(server: Arc<Server>, admin: bool) -> Router {
    let slots = if admin { 6 } else { server.limit + 40 };
    let e = Endpoint {
        server,
        admin,
        slots: Arc::new(Semaphore::new(slots)),
    };
    macro_rules! asset {
        ($file:literal,$mime:literal) => {
            get(|| async {
                (
                    [(header::CONTENT_TYPE, $mime)],
                    &include_bytes!(concat!("../web/", $file))[..],
                )
            })
        };
    }
    let router = Router::new()
        .route("/", asset!("index.html", "text/html; charset=utf-8"))
        .route(
            "/app.js",
            asset!("app.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/handoff.js",
            asset!("handoff.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/rtc.js",
            asset!("rtc.js", "text/javascript; charset=utf-8"),
        )
        .route("/lume.css", asset!("lume.css", "text/css; charset=utf-8"))
        .route("/lago.png", asset!("lago.png", "image/png"))
        .route("/lume.svg", asset!("lume.svg", "image/svg+xml"))
        .route("/lume.png", asset!("lume.png", "image/png"))
        .route("/lume.woff2", asset!("lume.woff2", "font/woff2"))
        .route(
            "/audio.js",
            asset!("audio.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/pcm.js",
            asset!("pcm.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/settings.js",
            asset!("settings.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/adaptive.js",
            asset!("adaptive.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/view.js",
            asset!("view.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/capture.js",
            asset!("capture.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/native.js",
            asset!("native.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/media.js",
            asset!("media.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/identity.js",
            asset!("identity.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/admin.js",
            asset!("admin.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/camera.js",
            asset!("camera.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/diagnostics.js",
            asset!("diagnostics.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/effects.js",
            asset!("effects.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/updates.js",
            asset!("updates.js", "text/javascript; charset=utf-8"),
        )
        // Voice detection and bitrate decisions, compiled from dsp/lib.rs.
        .route(
            "/media.wasm",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "application/wasm")],
                    &include_bytes!(concat!(env!("OUT_DIR"), "/media.wasm"))[..],
                )
            }),
        )
        .route(
            "/summary",
            get(|State(e): State<Endpoint>| async move {
                axum::Json(
                    e.server
                        .room
                        .lock()
                        .unwrap()
                        .as_ref()
                        .map(|r| r.summary())
                        .unwrap_or(Value::Null),
                )
            }),
        )
        .route("/sharing.js", asset!("sharing.js", "text/javascript; charset=utf-8"))
        .route("/preview/{name}", get(public_frame))
        .route("/ws", get(upgrade));
    // Accounts live on the host computer. Only the host page, with its key,
    // reaches them. Guests sign in through their own Lume.
    let router = if admin {
        router.route(
            "/account",
            axum::routing::post(accounts::local)
                .layer(axum::extract::DefaultBodyLimit::max(32768)),
        )
    } else {
        router
    };
    let router = if admin && e.server.bridge.is_some() {
        router
            .route("/native", get(native::upgrade))
            .route("/relay/{id}/ws", get(native::relay))
    } else {
        router
    };
    router
        .layer(middleware::from_fn_with_state(e.clone(), guard))
        .with_state(e)
}
async fn reject(ws: &mut WebSocket, reason: &str) {
    let msg = json!({"t":"error","reason":reason}).to_string();
    let _ = ws.send(Message::Text(msg.into())).await;
    let _ = ws.send(Message::Close(None)).await;
}
// Test rooms can opt in to a TURN service on this computer only. Never send
// production TURN credentials to a local test or to a LAN room.
fn ice_config(online: bool, local: bool) -> Value {
    if !online {
        if local
            && let (Ok(port), Ok(user), Ok(secret)) = (
                std::env::var("LUME_LOCAL_TURN_PORT"),
                std::env::var("LUME_LOCAL_TURN_USER"),
                std::env::var("LUME_LOCAL_TURN_PASS"),
            )
            && let Ok(port) = port.parse::<u16>()
            && port >= 1024
            && !user.is_empty()
            && !secret.is_empty()
        {
            return json!([{"urls":[format!("turn:127.0.0.1:{port}?transport=udp"),format!("turn:127.0.0.1:{port}?transport=tcp")],"username":user,"credential":secret}]);
        }
        return json!([]);
    }
    let mut list = vec![json!({"urls":"stun:stun.cloudflare.com:3478"})];
    if let (Ok(url), Ok(user), Ok(pass)) = (
        std::env::var("LUME_TURN_URL"),
        std::env::var("LUME_TURN_USER"),
        std::env::var("LUME_TURN_PASS"),
    ) && (url.starts_with("turn:") || url.starts_with("turns:"))
        && !user.is_empty()
        && !pass.is_empty()
    {
        list.push(json!({"urls":url,"username":user,"credential":pass}));
    }
    Value::Array(list)
}
async fn session(e: Endpoint, mut ws: WebSocket) {
    let Ok(Some(Ok(Message::Text(msg)))) = timeout(Duration::from_secs(8), ws.recv()).await else {
        return;
    };
    // Signed-in people first ask for a challenge and answer with a signature
    // made by their account key. The challenge names this room's address.
    let mut challenge = String::new();
    let msg = if msg.as_str() == "identify" {
        challenge = format!(
            "lume-join-v1|{}|{}",
            origin_for(&e).unwrap_or_default(),
            secret()
        );
        let ask = json!({"t":"challenge","challenge":challenge}).to_string();
        if ws.send(Message::Text(ask.into())).await.is_err() {
            return;
        }
        let Ok(Some(Ok(Message::Text(next)))) = timeout(Duration::from_secs(15), ws.recv()).await
        else {
            return;
        };
        next
    } else {
        msg
    };
    let Ok(hello) = serde_json::from_str::<Hello>(&msg) else {
        return;
    };
    if !hello.uid.is_empty()
        && (challenge.is_empty() || !accounts::verify(&hello.uid, &hello.proof, &challenge))
    {
        return reject(&mut ws, "Assinatura da conta inválida.").await;
    }
    let Some(name) = clean_name(&hello.name) else {
        return reject(
            &mut ws,
            "Use até 26 letras, números, espaços, ponto, hífen ou sublinhado.",
        )
        .await;
    };
    let server = e.server;
    let (tx, mut rx) = mpsc::channel::<axum::extract::ws::Utf8Bytes>(256);
    let connection = if let Some(token) = hello.resume {
        server
            .room
            .lock()
            .unwrap()
            .as_mut()
            .ok_or("Sala encerrada.")
            .and_then(|r| r.resume(hello.id, &token, tx, e.admin))
    } else if e.admin {
        if !matches(&server.key, &hello.key) || server.active.swap(true, Ordering::SeqCst) {
            return reject(&mut ws, "Sessão local inválida ou em uso.").await;
        }
        let mut pin = None;
        let origin = if let Some(ip) = hello.lan {
            match lan::start(ip, routes(server.clone(), false), server.state.subscribe()).await {
                Ok((url, hash)) => {
                    pin = Some(hash);
                    url
                }
                Err(_) => {
                    server.active.store(false, Ordering::SeqCst);
                    return reject(
                        &mut ws,
                        "Não foi possível abrir a interface de rede selecionada.",
                    )
                    .await;
                }
            }
        } else if hello.online {
            match tunnel::start(server.guest_port).await {
                Ok((origin, t)) => {
                    server.helpers.lock().unwrap().push(t.killer());
                    if *server.state.borrow() != RUNNING {
                        return;
                    }
                    let weak = Arc::downgrade(&server);
                    let mut stop = server.state.subscribe();
                    tokio::spawn(async move {
                        tokio::select! {
                            _ = t.exited() => {
                                if let Some(s) = weak.upgrade()
                                    && let Some(r) = s.room.lock().unwrap().as_mut()
                                {
                                    r.end("O túnel foi encerrado. Crie outra sala.")
                                }
                            }
                            _ = halted(&mut stop) => {}
                        }
                        drop(t);
                    });
                    origin
                }
                Err(err) => {
                    server.active.store(false, Ordering::SeqCst);
                    return reject(&mut ws, err).await;
                }
            }
        } else {
            format!("http://127.0.0.1:{}", server.guest_port)
        };
        let mut room = Room::new(
            name,
            tx,
            origin,
            ice_config(
                hello.online && pin.is_none(),
                !hello.online && pin.is_none(),
            ),
            pin,
            server.limit,
        );
        if !room.setup(hello.uid, hello.friends, hello.blocked) {
            server.set(HALTED);
            return reject(&mut ws, "Não foi possível recuperar as permissões da sala.").await;
        }
        *server.room.lock().unwrap() = Some(room);
        Ok((0, 0))
    } else {
        server
            .room
            .lock()
            .unwrap()
            .as_mut()
            .ok_or("Sala encerrada.")
            .and_then(|r| r.join(&hello.key, name, tx, hello.uid))
    };
    let (id, rev) = match connection {
        Ok(v) => v,
        Err(err) => return reject(&mut ws, err).await,
    };
    let mut beat = interval(Duration::from_secs(6));
    let mut seen = Instant::now();
    let mut window = Instant::now();
    let mut frames = 0;
    let mut bytes = 0;
    let mut commands = 0;
    let mut leave = false;
    loop {
        if rx.len() >= rx.max_capacity() {
            break;
        }
        let output = tokio::select! {
        _=beat.tick()=>{
        if seen.elapsed()>Duration::from_secs(22){break}
        Message::Ping(Vec::new().into())}
        msg=rx.recv()=>{
        let Some(text)=msg else{break};Message::Text(text)}
        recv=ws.recv()=>{
        seen=Instant::now();
        if window.elapsed()>=Duration::from_secs(1){window=seen;frames=0;bytes=0;commands=0}
        frames+=1;if frames>256{break}
        match recv{
        Some(Ok(Message::Text(data)))=>{
        bytes+=data.len();if bytes>768*1024{break}
        let Ok(event)=serde_json::from_str::<Event>(&data)else{leave=true;break};
        if !matches!(&event,Event::Signal{..}|Event::Watch{..}){commands+=1;if commands>32{break}}
        let mut lock=server.room.lock().unwrap();
        let Some(r)=lock.as_mut()else{break};
        if !r.current(id,rev){break}
        if !r.handle(id,event){leave=true;break}
        continue;
        }
        Some(Ok(Message::Ping(_)))|Some(Ok(Message::Pong(_)))=>continue,
        _=>break,
        }
        }
        };
        if !matches!(
            timeout(Duration::from_secs(5), ws.send(output)).await,
            Ok(Ok(()))
        ) {
            break;
        }
    }
    if let Some(r) = server.room.lock().unwrap().as_mut() {
        r.disconnect(id, rev, leave)
    }
    let _ = timeout(Duration::from_millis(200), ws.send(Message::Close(None))).await;
}
/// Opens a URL in the default browser without a command shell.
pub fn open_browser(url: &str) -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let wide: Vec<_> = url.encode_utf16().chain([0]).collect();
        unsafe {
            (ShellExecuteW(
                std::ptr::null_mut(),
                std::ptr::null(),
                wide.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            ) as isize)
                > 32
        }
    }
    #[cfg(not(windows))]
    {
        let cmd = if cfg!(target_os = "macos") {
            "/usr/bin/open"
        } else {
            "xdg-open"
        };
        std::process::Command::new(cmd)
            .arg(url)
            .stdin(std::process::Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    }
}

/// Starts a core on the current Tokio runtime.
pub async fn start(opts: Options) -> io::Result<Core> {
    let local = TcpListener::bind("127.0.0.1:0").await?;
    let guests = TcpListener::bind("127.0.0.1:0").await?;
    let (state, _) = watch::channel(RUNNING);
    let s = Arc::new(Server {
        key: secret(),
        host_origin: format!("http://{}", local.local_addr()?),
        guest_port: guests.local_addr()?.port(),
        active: false.into(),
        room: Mutex::new(None),
        state,
        limit: opts.capacity.clamp(2, 128),
        helpers: Mutex::new(Vec::new()),
        bridge: opts
            .shell
            .map(|shell| native::Bridge::new(shell, opts.data_dir.clone())),
        directory: accounts::Directory::new(),
    });
    accounts::init(opts.data_dir.as_deref());
    let url = format!("{}/#h={}", s.host_origin, s.key);
    let owner = routes(s.clone(), true);
    let visitors = routes(s.clone(), false);
    let mut stop = s.state.subscribe();
    tokio::spawn(async move {
        tokio::select! {
            _ = axum::serve(local, owner) => {},
            _ = closed(&mut stop) => {},
        }
    });
    let mut stop = s.state.subscribe();
    tokio::spawn(async move {
        tokio::select! {
            _ = axum::serve(guests, visitors) => {},
            _ = halted(&mut stop) => {},
        }
    });
    let weak = Arc::downgrade(&s);
    let mut stop = s.state.subscribe();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = sleep(Duration::from_millis(500)) => {},
                _ = halted(&mut stop) => return,
            }
            let Some(back) = weak.upgrade() else { return };
            let ended = if let Some(r) = back.room.lock().unwrap().as_mut() {
                r.sweep();
                r.ended
            } else {
                false
            };
            if ended {
                sleep(Duration::from_millis(350)).await;
                back.set(HALTED);
                return;
            }
        }
    });
    Ok(Core { server: s, url })
}
