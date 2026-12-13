mod accounts;
mod lan;
mod policy;
mod room;
#[cfg(windows)]
mod system_audio;
mod tunnel;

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
use room::{Event, Room, clean_name, matches, secret};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::{
    net::TcpListener,
    sync::{Notify, Semaphore, mpsc},
    time::{interval, sleep, timeout},
};

struct Server {
    directory: accounts::Directory,
    embedded: bool,
    key: String,
    host_origin: String,
    guest_port: u16,
    active: AtomicBool,
    room: Mutex<Option<Room>>,
    shutdown: Notify,
    limit: usize,
}
#[derive(Clone)]
struct Endpoint {
    server: Arc<Server>,
    admin: bool,
    slots: Arc<Semaphore>,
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
    let wasm = if e.admin && e.server.embedded {
        " 'wasm-unsafe-eval'"
    } else {
        ""
    };
    let csp = format!(
        "default-src 'none'; script-src 'self'{wasm}; style-src 'self'; font-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' {ws}{extra}; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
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
    Router::new()
        .route("/", asset!("index.html", "text/html; charset=utf-8"))
        .route(
            "/app.js",
            asset!("app.js", "text/javascript; charset=utf-8"),
        )
        .route(
            "/rtc.js",
            asset!("rtc.js", "text/javascript; charset=utf-8"),
        )
        .route("/lume.css", asset!("lume.css", "text/css; charset=utf-8"))
        .route("/lago.png", asset!("lago.png", "image/png"))
        .route("/lume.svg", asset!("lume.svg", "image/svg+xml"))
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
            "/account",
            axum::routing::post(accounts::local).layer(axum::extract::DefaultBodyLimit::max(32768)),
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
        .route("/ws", get(upgrade))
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
    let mut challenge = String::new();
    let msg = if msg.as_str() == "identify" {
        challenge = format!(
            "lume-join-v1|{}|{}",
            origin_for(&e).unwrap_or_default(),
            secret()
        );
        if ws
            .send(Message::Text(
                json!({"t":"challenge","challenge":challenge})
                    .to_string()
                    .into(),
            ))
            .await
            .is_err()
        {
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
    let (tx, mut rx) = mpsc::channel::<String>(256);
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
            match lan::start(ip, routes(server.clone(), false)).await {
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
                Ok((origin, mut t)) => {
                    let weak = Arc::downgrade(&server);
                    tokio::spawn(async move {
                        t.exited().await;
                        if let Some(s) = weak.upgrade()
                            && let Some(r) = s.room.lock().unwrap().as_mut()
                        {
                            r.end("O túnel foi encerrado. Crie outra sala.")
                        }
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
            server.active.store(false, Ordering::SeqCst);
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
        let Some(text)=msg else{break};Message::Text(text.into())}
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
fn launch(url: &str) -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let wide: Vec<_> = url.encode_utf16().chain([0]).collect();
        // Pass a URL directly to the default browser without a command shell.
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
            .status()
            .is_ok_and(|s| s.success())
    }
}
#[tokio::main(worker_threads = 2)]
pub async fn cli() -> std::io::Result<()> {
    if std::env::args().any(|a| a == "--directory") {
        return accounts::serve().await;
    }
    if std::env::args().any(|a| a == "--backup") {
        return accounts::backup().map_err(std::io::Error::other);
    }
    #[cfg(windows)]
    {
        let args: Vec<_> = std::env::args().collect();
        if matches!(
            args.get(1).map(|s| s.as_str()),
            Some("--sessions" | "--exclude" | "--include")
        ) {
            return system_audio::run(&args).map_err(|e| std::io::Error::other(e.to_string()));
        }
    }
    serve(None).await
}

/// The native shell provides only its own authenticated routes. Guest sockets
/// use the original router and never receive the local admin capability.
pub struct Embedded {
    pub data_dir: std::path::PathBuf,
    pub ready: tokio::sync::oneshot::Sender<String>,
    pub stop: tokio::sync::oneshot::Receiver<()>,
    pub handlers: Router,
}

async fn protect_native(
    State(s): State<Arc<Server>>,
    req: axum::extract::Request,
    next: Next,
) -> Response {
    let headers = req.headers();
    let get = |name: &str| {
        headers
            .get(name)
            .and_then(|h| h.to_str().ok())
            .unwrap_or("")
    };
    if get("origin") != s.host_origin
        || get("host") != &s.host_origin[7..]
        || !matches(&s.key, get("x-lume"))
        || req.method() != axum::http::Method::POST
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut res = next.run(req).await;
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

#[cfg(target_os = "linux")]
pub fn browser_desktop(data_dir: std::path::PathBuf) -> std::io::Result<()> {
    accounts::DESKTOP_DATA
        .set(data_dir)
        .map_err(|_| std::io::Error::other("Núcleo já iniciado"))?;
    cli()
}

pub async fn run_embedded(config: Embedded) -> std::io::Result<()> {
    accounts::DESKTOP_DATA
        .set(config.data_dir.clone())
        .map_err(|_| std::io::Error::other("Núcleo já iniciado"))?;
    serve(Some(config)).await
}

async fn serve(config: Option<Embedded>) -> std::io::Result<()> {
    let local = TcpListener::bind("127.0.0.1:0").await?;
    let guests = TcpListener::bind("127.0.0.1:0").await?;
    let s = Arc::new(Server {
        directory: accounts::Directory::new(),
        embedded: config.is_some(),
        key: secret(),
        host_origin: format!("http://{}", local.local_addr()?),
        guest_port: guests.local_addr()?.port(),
        active: false.into(),
        room: Mutex::new(None),
        shutdown: Notify::new(),
        limit: std::env::var("LUME_CAPACITY")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(24usize)
            .clamp(2, 128),
    });
    let url = format!("{}/#h={}", s.host_origin, s.key);
    let mut owner = routes(s.clone(), true);
    let visitors = routes(s.clone(), false);
    let stop = if let Some(native) = config {
        let extra = native
            .handlers
            .layer(middleware::from_fn_with_state(s.clone(), protect_native));
        owner = owner.nest("/desktop", extra);
        native
            .ready
            .send(url)
            .map_err(|_| std::io::Error::other("Janela encerrada"))?;
        Some(native.stop)
    } else {
        println!(
            "Lume {} • Compartilhamento de tela\nMantenha o Lume aberto. Convide pelo botão dentro da sala.",
            env!("CARGO_PKG_VERSION")
        );
        if std::env::args().any(|a| a == "--no-open") || !launch(&url) {
            println!("Endereço local privado. Não envie a ninguém.\n{url}")
        }
        None
    };
    let back = s.clone();
    tokio::spawn(async move {
        loop {
            sleep(Duration::from_millis(500)).await;
            let ended = if let Some(r) = back.room.lock().unwrap().as_mut() {
                r.sweep();
                r.ended
            } else {
                false
            };
            if ended {
                sleep(Duration::from_millis(350)).await;
                back.shutdown.notify_one();
                break;
            }
        }
    });
    let managed = s.embedded || std::env::args().any(|s| s == "--desktop");
    if managed && !s.embedded {
        let b = s.clone();
        std::thread::spawn(move || {
            let mut s = String::new();
            let _ = std::io::stdin().read_line(&mut s);
            b.shutdown.notify_one();
        });
    }
    tokio::select! {
        result=axum::serve(local,owner)=>result?,
        result=axum::serve(guests,visitors)=>result?,
        _=tokio::signal::ctrl_c(), if !s.embedded=>{},
        _=async { if let Some(stop) = stop { let _=stop.await; } else { std::future::pending::<()>().await; } }=>{},
        _=s.shutdown.notified()=>{},
        _=async {loop{sleep(Duration::from_secs(900)).await;if !managed && !s.active.load(Ordering::SeqCst){break}}}=>{},
    }
    Ok(())
}
