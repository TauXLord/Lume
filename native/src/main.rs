#![cfg_attr(windows, windows_subsystem = "windows")]
#[cfg(target_os = "linux")]
mod linux;
mod profile;
use base64::{Engine, engine::general_purpose::STANDARD};
use std::{io, path::PathBuf};
use tauri::{WebviewUrl, WebviewWindowBuilder, webview::NewWindowResponse};
use tokio::sync::oneshot;

fn profile_dir() -> io::Result<PathBuf> {
    if let Some(path) = std::env::var_os("LUME_DATA") {
        return Ok(PathBuf::from(path).join("native"));
    }
    dirs::config_dir()
        .map(|p| p.join("Lume"))
        .ok_or_else(|| io::Error::other("Pasta do perfil indisponível"))
}

fn allowed(page: &tauri::Url, origin: &tauri::Url) -> bool {
    page.origin() == origin.origin()
        && page.username().is_empty()
        && page.password().is_none()
        && page.query().is_none()
        && page.path() == "/"
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(feature = "qa")]
    assert!(
        std::env::var_os("LUME_DATA").is_some(),
        "QA exige diretório de teste"
    );
    let dir = profile_dir()?;
    let data_dir = std::env::var_os("LUME_DATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| dir.join("dados"));
    #[cfg(all(target_os = "linux", not(feature = "qa")))]
    if std::env::args().nth(1).as_deref() == Some("--browser") {
        return Ok(lume::browser_desktop(data_dir)?);
    }
    let (ready, receive) = oneshot::channel();
    let (stop, shutdown) = oneshot::channel();
    let worker = std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .worker_threads(2)
            .build()?;
        rt.block_on(lume::run_embedded(lume::Embedded {
            ready,
            stop: shutdown,
            data_dir,
            handlers: profile::handlers(dir),
        }))
    });
    let url = tauri::Url::parse(&receive.blocking_recv()?)?;
    let dsp = STANDARD.encode(include_bytes!(concat!(env!("OUT_DIR"), "/media.wasm")));
    let setup = include_str!("bridge.js")
        .replace("__MEDIA_WASM__", &dsp)
        .replace("__PLATFORM__", std::env::consts::OS)
        .replace("__ARCH__", std::env::consts::ARCH)
        .replace("__VERSION__", env!("CARGO_PKG_VERSION"))
        .replace("__ORIGIN__", &url.origin().ascii_serialization());
    let result = tauri::Builder::default()
        .setup(move |app| {
            let handle = app.handle().clone();
            #[cfg(target_os = "linux")]
            let trusted = url.clone();
            let first = if cfg!(target_os = "linux") {
                tauri::Url::parse("about:blank")?
            } else {
                url.clone()
            };
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(first))
                .title("Lume Native • Beta 5")
                .inner_size(1220., 810.)
                .min_inner_size(740., 540.)
                .initialization_script(setup)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_navigation(move |next| {
                    if next.origin() == url.origin() && next.path() == "/restart" {
                        handle.request_restart();
                        return false;
                    }
                    allowed(next, &url)
                });
            #[cfg(feature = "qa")]
            let window = {
                let task = match std::env::var("LUME_QA_MODE").as_deref() {
                    Ok("register") => "register",
                    Ok("login") => "login",
                    _ => "bench",
                };
                window
                    .initialization_script(include_str!("qa.js").replace("__TASK__", task))
                    .on_document_title_changed(|_, title| {
                        if let Some(stage) = title
                            .strip_prefix("QA:")
                            .filter(|t| t.len() < 20 && t.bytes().all(|b| b.is_ascii_lowercase()))
                        {
                            eprintln!("WebView: {stage}");
                        }
                    })
            };
            let _window = window.build()?;
            #[cfg(target_os = "linux")]
            _window.with_webview(move |view| {
                use webkit2gtk::WebViewExt;
                linux::setup(&view.inner(), trusted.clone());
                view.inner().load_uri(trusted.as_str());
            })?;
            Ok(())
        })
        .build(tauri::generate_context!())?;
    let mut stop = Some(stop);
    result.run(move |_, event| {
        if matches!(event, tauri::RunEvent::Exit)
            && let Some(tx) = stop.take()
        {
            let _ = tx.send(());
        }
    });
    if let Ok(r) = worker.join() {
        r?
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_navigation_only() {
        let root = tauri::Url::parse("http://127.0.0.1:4567/").unwrap();
        assert!(allowed(&root, &root));
        for u in [
            "https://example.org",
            "http://127.0.0.1:4568/",
            "http://127.0.0.1:4567/account",
            "http://user@127.0.0.1:4567/",
        ] {
            assert!(!allowed(&tauri::Url::parse(u).unwrap(), &root));
        }
    }
}

#[cfg(test)]
mod transport_test;
