//! Updates from this repository's GitHub releases. Tauri's updater checks the
//! minisign signature of every package against the public key built into the
//! app (tauri.conf.json) before anything is installed.
use serde_json::{Value, json};
use std::sync::{
    Mutex,
    atomic::{AtomicBool, Ordering},
};
use tauri::{AppHandle, Url};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::broadcast;

const REPO: &str = "TauXLord/Lume";

#[derive(Default)]
pub struct Updates {
    in_call: AtomicBool,
    busy: AtomicBool,
    channel: Mutex<String>,
    found: Mutex<Option<Update>>,
    ready: Mutex<Option<(Update, Vec<u8>)>>,
}

fn notify(events: &broadcast::Sender<Value>, mut data: Value) {
    data["kind"] = json!("update");
    let _ = events.send(data);
}

/// Picks the newest release for the channel, newer than this app.
/// "beta" includes pre-releases; "stable" does not. Drafts never count.
fn newest<'a>(list: &'a [Value], channel: &str, current: &semver::Version) -> Option<&'a Value> {
    list.iter()
        .filter(|r| r["draft"] == false)
        .filter_map(|r| {
            let tag = r["tag_name"].as_str()?;
            let v = semver::Version::parse(tag.strip_prefix('v')?).ok()?;
            let stable = r["prerelease"] == false && v.pre.is_empty();
            (v > *current && (channel == "beta" || stable)).then_some((v, r))
        })
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, r)| r)
}

/// Only files of this repository's releases are accepted.
fn release_file(url: &str) -> Option<Url> {
    let prefix = format!("https://github.com/{REPO}/releases/download/");
    url.starts_with(&prefix).then(|| url.parse().ok()).flatten()
}

impl Updates {
    pub fn set_in_call(&self, value: bool) {
        self.in_call.store(value, Ordering::SeqCst)
    }

    /// Runs one step at a time. Errors reach the page as update messages.
    pub async fn run(
        &self,
        app: &AppHandle,
        events: &broadcast::Sender<Value>,
        op: &str,
        args: &Value,
    ) -> Result<Value, String> {
        if self.busy.swap(true, Ordering::SeqCst) {
            return Ok(Value::Null);
        }
        let result = match op {
            "check" => self.check(app, events, args).await,
            "download" => self.download(events).await,
            "install" => self.install(app).await,
            _ => Err("Operação indisponível.".into()),
        };
        self.busy.store(false, Ordering::SeqCst);
        if let Err(text) = result {
            let ready = self.ready.lock().unwrap().is_some();
            let retry = self.found.lock().unwrap().is_some() && !ready;
            notify(
                events,
                json!({
                    "phase": if ready { "ready" } else { "error" },
                    "retry": if retry { json!("download") } else { Value::Null },
                    "text": text.chars().take(160).collect::<String>(),
                }),
            );
        }
        Ok(Value::Null)
    }

    async fn check(
        &self,
        app: &AppHandle,
        events: &broadcast::Sender<Value>,
        args: &Value,
    ) -> Result<(), String> {
        let channel = if args["channel"] == "stable" { "stable" } else { "beta" };
        {
            let mut current = self.channel.lock().unwrap();
            if *current != channel {
                self.ready.lock().unwrap().take();
                channel.clone_into(&mut current);
            }
        }
        if self.ready.lock().unwrap().is_some() {
            notify(events, json!({"phase":"ready","text":"Atualização já verificada."}));
            return Ok(());
        }
        self.found.lock().unwrap().take();
        let version = app.package_info().version.clone();
        let list: Vec<Value> = reqwest::Client::new()
            .get(format!("https://api.github.com/repos/{REPO}/releases?per_page=40"))
            .header("User-Agent", format!("Lume/{version}"))
            .header("Accept", "application/vnd.github+json")
            .timeout(std::time::Duration::from_secs(20))
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|_| "Não foi possível consultar as versões no GitHub.")?
            .json()
            .await
            .map_err(|_| "Resposta inválida do GitHub.")?;
        let Some(release) = newest(&list, channel, &version) else {
            notify(events, json!({"phase":"idle","text":"Nenhuma versão mais recente neste canal."}));
            return Ok(());
        };
        let manifest = release["assets"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|a| a["name"] == "latest.json")
            .and_then(|a| release_file(a["browser_download_url"].as_str()?))
            .ok_or("Esta versão não tem pacote de atualização.")?;
        let update = app
            .updater_builder()
            .endpoints(vec![manifest])
            .map_err(|e| e.to_string())?
            .build()
            .map_err(|e| e.to_string())?
            .check()
            .await
            .map_err(|_| "Não há pacote desta versão para este computador.")?;
        let Some(update) = update else {
            notify(events, json!({"phase":"idle","text":"Nenhuma versão mais recente neste canal."}));
            return Ok(());
        };
        if release_file(update.download_url.as_str()).is_none() {
            return Err("Endereço do pacote fora do repositório oficial.".into());
        }
        let notes: String = release["body"].as_str().unwrap_or("").chars().take(5000).collect();
        notify(
            events,
            json!({
                "phase": "found",
                "text": format!("v{} · {}-{}", update.version, std::env::consts::OS, std::env::consts::ARCH),
                "notes": notes,
            }),
        );
        *self.found.lock().unwrap() = Some(update);
        if args["automatic"] == true {
            self.download(events).await?;
        }
        Ok(())
    }

    async fn download(&self, events: &broadcast::Sender<Value>) -> Result<(), String> {
        let update = self
            .found
            .lock()
            .unwrap()
            .clone()
            .ok_or("Consulte a versão antes de baixar.")?;
        if self.ready.lock().unwrap().is_some() {
            return Ok(());
        }
        let mut have = 0usize;
        let mut last = u64::MAX;
        // The updater checks the signature before returning the bytes.
        let bytes = update
            .download(
                |n, total| {
                    have += n;
                    if let Some(total) = total.filter(|t| *t > 0) {
                        let percent = (have as u64 * 100 / total).min(100);
                        if percent != last {
                            last = percent;
                            notify(events, json!({"phase":"progress","percent":percent}));
                        }
                    }
                },
                || {},
            )
            .await
            .map_err(|e| match e {
                tauri_plugin_updater::Error::Minisign(_)
                | tauri_plugin_updater::Error::SignatureUtf8(_)
                | tauri_plugin_updater::Error::Base64(_) => {
                    "Assinatura oficial não confirmada. Download bloqueado.".to_string()
                }
                _ => "O download falhou. Tente novamente.".to_string(),
            })?;
        *self.ready.lock().unwrap() = Some((update, bytes));
        let text = if self.in_call.load(Ordering::SeqCst) {
            "Pronta para instalar ao sair da sala."
        } else {
            "Download verificado. Clique em Instalar."
        };
        notify(events, json!({"phase":"ready","text":text}));
        Ok(())
    }

    async fn install(&self, app: &AppHandle) -> Result<(), String> {
        if self.in_call.load(Ordering::SeqCst) {
            return Err("Encerre a chamada antes de instalar.".into());
        }
        let (update, bytes) = self
            .ready
            .lock()
            .unwrap()
            .take()
            .ok_or("Baixe a atualização antes de instalar.")?;
        // Windows starts the installer and closes the app. macOS replaces the
        // app bundle. Linux asks for the system password to install the .deb.
        tauri::async_runtime::spawn_blocking(move || update.install(bytes))
            .await
            .map_err(|_| "A instalação falhou.".to_string())?
            .map_err(|_| "A instalação foi cancelada ou falhou.".to_string())?;
        app.restart();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn channels_and_drafts() {
        let current = semver::Version::parse("2.0.0-beta.6").unwrap();
        let list = vec![
            json!({"tag_name":"v2.0.0-beta.9","draft":true,"prerelease":true}),
            json!({"tag_name":"v2.0.0-beta.7","draft":false,"prerelease":true}),
            json!({"tag_name":"v2.0.0-beta.5","draft":false,"prerelease":true}),
            json!({"tag_name":"v2.0.0","draft":false,"prerelease":false}),
            json!({"tag_name":"latest","draft":false,"prerelease":false}),
        ];
        assert_eq!(newest(&list, "beta", &current).unwrap()["tag_name"], "v2.0.0");
        assert_eq!(newest(&list[..3], "beta", &current).unwrap()["tag_name"], "v2.0.0-beta.7");
        assert!(newest(&list[..3], "stable", &current).is_none());
        assert!(release_file("https://github.com/TauXLord/Lume/releases/download/v2/latest.json").is_some());
        assert!(release_file("https://github.com/other/Lume/releases/download/v2/latest.json").is_none());
        assert!(release_file("https://example.org/TauXLord/Lume/releases/download/x").is_none());
    }
}
