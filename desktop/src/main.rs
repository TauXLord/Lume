// Lume desktop app on Tauri 2. The Rust core runs inside this process.
// Windows and macOS show the room in the system webview (WebView2, WKWebView),
// which provides WebRTC. WebKitGTK on Linux ships without WebRTC, so on Linux
// a small native GTK window stays open and the room opens in the browser.
// No window gets Tauri IPC: the page talks only to the core.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod updates;
mod vault;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, RunEvent, Url};
use tauri_plugin_deep_link::DeepLinkExt;
use tokio::sync::{broadcast, mpsc};

/// The system webview can run the call (WebRTC and screen capture).
const IN_WINDOW: bool = cfg!(any(windows, target_os = "macos"));

#[derive(Default)]
struct Current {
    core: Mutex<Option<lume::Core>>,
    origin: Mutex<String>,
}

struct Desktop {
    app: AppHandle,
    restart: mpsc::UnboundedSender<()>,
    events: broadcast::Sender<Value>,
    updates: Arc<updates::Updates>,
    /// Invitation from a lume:// link that no page has received yet.
    pending: Mutex<Option<String>>,
}

impl Desktop {
    /// lume://join/<invite>: hands the invitation to the open page, which
    /// asks for confirmation before it requests entry.
    fn invite(&self, url: &str) {
        if !url.starts_with("lume://join/") || url.len() >= 700 {
            return;
        }
        let delivered = self
            .events
            .send(json!({"kind": "join", "url": url}))
            .is_ok_and(|n| n > 0);
        if !delivered {
            *self.pending.lock().unwrap() = Some(url.to_string());
        }
        #[cfg(any(windows, target_os = "macos"))]
        if let Some(w) = self.app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
        #[cfg(target_os = "linux")]
        if !delivered {
            linux::open_room(&self.app)
        }
    }
}
impl lume::Shell for Desktop {
    fn kind(&self) -> &'static str {
        if IN_WINDOW { "window" } else { "browser" }
    }
    fn indicator(&self, title: &str) {
        #[cfg(any(windows, target_os = "macos"))]
        if let Some(w) = self.app.get_webview_window("main") {
            use tauri::window::{ProgressBarState, ProgressBarStatus};
            let _ = w.set_title(title);
            let on = title.contains("TELA");
            let _ = w.set_progress_bar(ProgressBarState {
                status: Some(if on { ProgressBarStatus::Normal } else { ProgressBarStatus::None }),
                progress: on.then_some(100),
            });
        }
        #[cfg(target_os = "linux")]
        linux::status(
            &self.app,
            match title.strip_prefix("Lume • ") {
                Some(rest) => format!("Sala aberta no navegador • {rest}"),
                None => "Sala aberta no navegador.".to_string(),
            },
        );
    }
    fn restartable(&self) -> bool {
        true
    }
    fn restart(&self) {
        let _ = self.restart.send(());
    }
    fn features(&self) -> &'static [&'static str] {
        #[cfg(target_os = "macos")]
        return &["vault", "updates", "join", "dataFolder", "browserCapture"];
        #[cfg(not(target_os = "macos"))]
        &["vault", "updates", "join", "dataFolder"]
    }
    fn call(&self, op: &str, args: Value) -> lume::ShellReply {
        let op = op.to_string();
        let app = self.app.clone();
        let events = self.events.clone();
        let updates = self.updates.clone();
        let pending = if op == "pending" {
            self.pending.lock().unwrap().take()
        } else {
            None
        };
        Box::pin(async move {
            match op.as_str() {
                "vault" => tauri::async_runtime::spawn_blocking(move || vault::call(&args))
                    .await
                    .map_err(|_| "Cofre indisponível.".to_string())?,
                "inCall" => {
                    updates.set_in_call(args["active"] != false);
                    Ok(Value::Null)
                }
                "pending" => Ok(json!(pending)),
                #[cfg(target_os = "macos")]
                "browserCapture" => {
                    let url = app.state::<Current>().core.lock().unwrap().as_ref()
                        .map(|core| core.url().to_owned()).ok_or("Sala indisponível.")?;
                    if !lume::open_browser(&url) {
                        return Err("Não foi possível abrir o navegador padrão.".into());
                    }
                    Ok(Value::Null)
                }
                "openData" => {
                    let dir = lume::default_data_dir().ok_or("Pasta indisponível.")?;
                    std::fs::create_dir_all(&dir).map_err(|_| "Não foi possível criar a pasta.")?;
                    #[cfg(windows)]
                    let command = "explorer.exe";
                    #[cfg(target_os = "macos")]
                    let command = "/usr/bin/open";
                    #[cfg(not(any(windows, target_os = "macos")))]
                    let command = "xdg-open";
                    // Fixed destination. No path, arguments or shell from the page.
                    tokio::process::Command::new(command).arg(dir).spawn()
                        .map_err(|_| "Não foi possível abrir a pasta.")?;
                    Ok(Value::Null)
                }
                _ => updates.run(&app, &events, &op, &args).await,
            }
        })
    }
    fn events(&self) -> Option<broadcast::Receiver<Value>> {
        Some(self.events.subscribe())
    }
}

fn origin_of(url: &Url) -> String {
    url.origin().ascii_serialization()
}

#[cfg(any(windows, target_os = "macos"))]
fn room_window(app: &AppHandle, url: Url) -> tauri::Result<()> {
    use tauri::{WebviewUrl, WebviewWindowBuilder, webview::NewWindowResponse, window::Color};
    if let Some(w) = app.get_webview_window("main") {
        return w.navigate(url);
    }
    let nav = app.clone();
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
        .title("Lume")
        .inner_size(1220.0, 810.0)
        .min_inner_size(740.0, 540.0)
        .background_color(Color(9, 13, 22, 255))
        // Only the private address of the current core may load in the window.
        .on_navigation(move |u| origin_of(u) == *nav.state::<Current>().origin.lock().unwrap())
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false);
    // A shared game usually covers the Lume window. Keep the page, its
    // capture and its encoder at full speed while it is hidden.
    #[cfg(windows)]
    let builder = builder.additional_browser_args(concat!(
        "--disable-features=msWebOOUI,msPdfOOUI,CalculateNativeWinOcclusion,msImageViewer,msEdgeImageViewer,msVisualSearch,msEdgeMouseGestures,msShowReadAloud,msEdgeTranslate,AutofillServerCommunication,UseEcoQoSForBackgroundProcess",
        " --disable-background-timer-throttling --disable-renderer-backgrounding",
        " --disable-backgrounding-occluded-windows"
    ));
    #[cfg(target_os = "macos")]
    let builder =
        builder.initialization_script("window.lumeMacWindow = true;").background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
    #[cfg(windows)]
    let builder = match lume::default_data_dir() {
        Some(root) => builder.data_directory(root.join("WebView2")),
        None => builder,
    };
    let window = builder.build()?;
    // The room is an app screen, not a web page: no browser menus, shortcuts,
    // zoom, autofill, image viewer or status bar.
    #[cfg(windows)]
    let _ = window.with_webview(|w| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::*;
        use windows_core::Interface;
        let Ok(core) = w.controller().CoreWebView2() else {
            return;
        };
        let Ok(settings) = core.Settings() else {
            return;
        };
        let _ = settings.SetAreDefaultContextMenusEnabled(false);
        let _ = settings.SetIsZoomControlEnabled(false);
        let _ = settings.SetIsStatusBarEnabled(false);
        if let Ok(s) = settings.cast::<ICoreWebView2Settings3>() {
            let _ = s.SetAreBrowserAcceleratorKeysEnabled(false);
        }
        if let Ok(s) = settings.cast::<ICoreWebView2Settings4>() {
            let _ = s.SetIsGeneralAutofillEnabled(false);
            let _ = s.SetIsPasswordAutosaveEnabled(false);
        }
        if let Ok(s) = settings.cast::<ICoreWebView2Settings5>() {
            let _ = s.SetIsPinchZoomEnabled(false);
        }
        if let Ok(s) = settings.cast::<ICoreWebView2Settings6>() {
            let _ = s.SetIsSwipeNavigationEnabled(false);
        }
    });
    #[cfg(not(windows))]
    drop(window);
    Ok(())
}

#[cfg(target_os = "linux")]
mod linux {
    use gtk::{glib, prelude::*};
    use std::cell::RefCell;
    use tauri::{AppHandle, Manager};

    thread_local! {
        static STATUS: RefCell<Option<gtk::Label>> = const { RefCell::new(None) };
    }

    pub fn open_room(app: &AppHandle) {
        let opened = app
            .state::<super::Current>()
            .core
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|c| lume::open_browser(c.url()));
        if !opened {
            status(app, "Não foi possível abrir o navegador padrão.".into())
        }
    }

    /// Updates the window from any thread.
    pub fn status(app: &AppHandle, text: String) {
        let _ = app.run_on_main_thread(move || {
            STATUS.with(|s| {
                if let Some(label) = &*s.borrow() {
                    label.set_text(&text)
                }
            })
        });
    }

    thread_local! {
        static WINDOW: RefCell<Option<gtk::Window>> = const { RefCell::new(None) };
    }

    /// Brings the control window to the front.
    pub fn present(app: &AppHandle) {
        let _ = app.run_on_main_thread(|| {
            WINDOW.with(|w| {
                if let Some(w) = &*w.borrow() {
                    w.present()
                }
            })
        });
    }

    /// Must run on the main thread, where Tauri initialized GTK.
    pub fn window(app: &AppHandle) {
        let win = gtk::Window::new(gtk::WindowType::Toplevel);
        win.set_title("Lume");
        win.set_icon_name(Some("lume-desktop"));
        win.set_default_size(440, 0);
        win.set_resizable(false);
        let column = gtk::Box::new(gtk::Orientation::Vertical, 12);
        column.set_border_width(24);
        let title = gtk::Label::new(None);
        title.set_markup("<span size='x-large' weight='bold'>Lume</span>");
        let state = gtk::Label::new(Some("Abrindo o Lume…"));
        state.set_line_wrap(true);
        let hint = gtk::Label::new(Some(
            "No Linux a sala abre no seu navegador, com voz, tela e o som dos aplicativos escolhidos pelo Lume. Mantenha esta janela aberta durante a chamada.",
        ));
        hint.set_line_wrap(true);
        hint.set_max_width_chars(48);
        hint.set_justify(gtk::Justification::Center);
        hint.style_context().add_class("dim-label");
        let open = gtk::Button::with_label("Abrir a sala no navegador");
        open.style_context().add_class("suggested-action");
        let quit = gtk::Button::with_label("Encerrar o Lume");
        let a = app.clone();
        open.connect_clicked(move |_| open_room(&a));
        let a = app.clone();
        quit.connect_clicked(move |_| a.exit(0));
        let a = app.clone();
        win.connect_delete_event(move |_, _| {
            a.exit(0);
            glib::Propagation::Stop
        });
        for w in [
            title.upcast_ref::<gtk::Widget>(),
            state.upcast_ref(),
            hint.upcast_ref(),
            open.upcast_ref(),
            quit.upcast_ref(),
        ] {
            column.pack_start(w, false, false, 0);
        }
        win.add(&column);
        win.show_all();
        STATUS.with(|s| *s.borrow_mut() = Some(state));
        WINDOW.with(|w| *w.borrow_mut() = Some(win));
    }
}

async fn supervise(app: AppHandle, shell: Arc<Desktop>, mut restart: mpsc::UnboundedReceiver<()>) {
    loop {
        let core = match lume::start(lume::Options {
            capacity: lume::capacity_from_env(),
            shell: Some(shell.clone()),
            data_dir: lume::default_data_dir(),
        })
        .await
        {
            Ok(core) => core,
            Err(e) => {
                eprintln!("Não foi possível iniciar o núcleo local: {e}");
                app.exit(1);
                return;
            }
        };
        let url: Url = core.url().parse().expect("endereço local");
        let state = app.state::<Current>();
        *state.origin.lock().unwrap() = origin_of(&url);
        #[cfg(any(windows, target_os = "macos"))]
        {
            let app2 = app.clone();
            let _ = app.run_on_main_thread(move || {
                if room_window(&app2, url).is_err() {
                    app2.exit(1)
                }
            });
        }
        #[cfg(target_os = "linux")]
        linux::status(
            &app,
            if lume::open_browser(url.as_str()) {
                "Sala aberta no navegador.".into()
            } else {
                "Não foi possível abrir o navegador padrão.".into()
            },
        );
        if let Some(old) = state.core.lock().unwrap().replace(core) {
            old.close();
        }
        if restart.recv().await.is_none() {
            return;
        }
    }
}

/// The updater leaves each downloaded installer in a temporary folder named
/// "<app>-<version>-updater-…", because the app exits to let it run. Remove
/// them on the next start. A file still in use stays for the next time.
fn clean_updates(name: &str) {
    let prefix = format!("{name}-");
    let Ok(dir) = std::fs::read_dir(std::env::temp_dir()) else {
        return;
    };
    for entry in dir.flatten() {
        let file = entry.file_name();
        let file = file.to_string_lossy();
        let Some((version, suffix)) = file.strip_prefix(&prefix)
            .and_then(|v| v.split_once("-updater-")) else { continue };
        if semver::Version::parse(version).is_err() || suffix.is_empty()
            || !entry.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        // Only delete known installer names. Leave other files and subdirectories alone.
        let Ok(files) = std::fs::read_dir(entry.path()) else { continue };
        for installer in files.flatten() {
            if installer.file_type().is_ok_and(|t| t.is_file())
                && ["exe", "msi"].iter().any(|ext| installer.file_name().to_string_lossy()
                    == format!("{prefix}{version}-installer.{ext}"))
            {
                let _ = std::fs::remove_file(installer.path());
            }
        }
        let _ = std::fs::remove_dir(entry.path());
    }
}

fn main() {
    let app = tauri::Builder::default()
        .manage(Current::default())
        // A second launch, for example from a lume:// link, hands its
        // arguments to the running app and exits. Must come first.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            #[cfg(any(windows, target_os = "macos"))]
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            #[cfg(target_os = "linux")]
            linux::present(app);
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let (tx, restart) = mpsc::unbounded_channel();
            let shell = Arc::new(Desktop {
                app: app.handle().clone(),
                restart: tx,
                events: broadcast::channel(32).0,
                updates: Arc::default(),
                pending: Mutex::new(None),
            });
            app.manage(shell.clone());
            #[cfg(target_os = "linux")]
            linux::window(app.handle());
            // The link that started the app, then links while it runs.
            if let Ok(Some(urls)) = app.deep_link().get_current()
                && let Some(url) = urls.first()
            {
                shell.invite(url.as_str())
            }
            let links = shell.clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    links.invite(url.as_str())
                }
            });
            let name = app.package_info().name.clone();
            std::thread::spawn(move || clean_updates(&name));
            tauri::async_runtime::spawn(supervise(app.handle().clone(), shell, restart));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Lume");
    app.run(|app, event| match event {
        // Windows and macOS: closing the room window ends the app. Linux has
        // no Tauri window and ends from its own control window.
        RunEvent::ExitRequested { code: None, api, .. } if !IN_WINDOW => api.prevent_exit(),
        RunEvent::Exit => {
            if let Some(core) = app.state::<Current>().core.lock().unwrap().take() {
                // Stops the tunnel helper and audio captures before the process ends.
                core.close();
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn removes_only_updater_leftovers() {
        let tmp = std::env::temp_dir();
        let name = format!("LumeTeste{}", std::process::id());
        let old = tmp.join(format!("{name}-2.0.0-beta.8-updater-x1"));
        let keep = tmp.join(format!("{name}-2.0.0-beta.8-updater-x2"));
        std::fs::create_dir_all(&keep).unwrap();
        std::fs::write(keep.join("notas.txt"), b"keep").unwrap();
        let other = tmp.join(format!("{name}-dados"));
        let foreign = tmp.join(format!("Outro{name}-2.0.0-updater-x1"));
        for d in [&old, &other, &foreign] {
            std::fs::create_dir_all(d).unwrap();
        }
        std::fs::write(old.join(format!("{name}-2.0.0-beta.8-installer.exe")), b"x").unwrap();
        super::clean_updates(&name);
        assert!(!old.exists());
        assert!(other.exists() && foreign.exists());
        assert!(keep.join("notas.txt").is_file());
        for d in [&other, &foreign, &keep] {
            std::fs::remove_dir_all(d).unwrap();
        }
    }
}
