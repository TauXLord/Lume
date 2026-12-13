//! Only reachable on the local control listener after the core verifies
//! Host, Origin and the per-launch secret. No arbitrary paths or commands.
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::StatusCode,
    routing::post,
};
use serde_json::{Value, json};
use std::{fs, io::Write, path::PathBuf, sync::Arc};

pub fn handlers(dir: PathBuf) -> Router {
    let router = Router::new();
    #[cfg(feature = "qa")]
    let router = router.route(
        "/test",
        post(
            |State(dir): State<Arc<PathBuf>>, Json(stage): Json<String>| async move {
                fs::create_dir_all(&*dir).unwrap();
                fs::write(dir.join("result"), stage).unwrap();
            },
        ),
    );
    router
        .route("/preferences", post(preferences))
        .route("/session", post(session))
        .layer(DefaultBodyLimit::max(131072))
        .with_state(Arc::new(dir))
}

async fn preferences(
    State(dir): State<Arc<PathBuf>>,
    Json(input): Json<Value>,
) -> Result<Json<Value>, StatusCode> {
    tokio::task::spawn_blocking(move || {
        let path = dir.join("ajustes-native.json");
        if input.is_null() {
            let file = if path.exists() {
                path
            } else {
                dir.join("ajustes-v2.json")
            };
            let settings = fs::metadata(&file)
                .ok()
                .filter(|m| m.is_file() && m.len() <= 130000)
                .and_then(|_| fs::read(file).ok())
                .and_then(|s| serde_json::from_slice::<Value>(&s).ok())
                .filter(Value::is_object)
                .unwrap_or_else(|| json!({}));
            return Ok(Json(settings));
        }
        let data = serde_json::to_vec(&input).map_err(|_| StatusCode::BAD_REQUEST)?;
        if !input.is_object() || data.len() > 130000 {
            return Err(StatusCode::BAD_REQUEST);
        }
        let save = || -> std::io::Result<()> {
            fs::create_dir_all(&*dir)?;
            let mut tmp = tempfile::NamedTempFile::new_in(&*dir)?;
            tmp.write_all(&data)?;
            tmp.as_file().sync_all()?;
            tmp.persist(path)?;
            Ok(())
        };
        save().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        Ok(Json(json!(true)))
    })
    .await
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
}

#[cfg(all(windows, not(feature = "qa")))]
fn credential(input: Value) -> Option<Value> {
    let entry = keyring::Entry::new("app.lume.native.local", "session-v1").ok()?;
    let valid = |s: &str| s.len() == 48 && s.bytes().all(|b| b.is_ascii_hexdigit());
    match input.get("op")?.as_str()? {
        "read" => entry
            .get_password()
            .ok()
            .filter(|s| valid(s))
            .map(Value::String),
        "remove" => Some(json!(matches!(
            entry.delete_credential(),
            Ok(()) | Err(keyring::Error::NoEntry)
        ))),
        "write" => Some(json!(
            entry
                .set_password(input.get("token")?.as_str().filter(|s| valid(s))?)
                .is_ok()
        )),
        _ => None,
    }
}

#[cfg(any(not(windows), feature = "qa"))]
fn credential(_: Value) -> Option<Value> {
    None
}

async fn session(Json(input): Json<Value>) -> Json<Value> {
    Json(
        tokio::task::spawn_blocking(move || credential(input))
            .await
            .ok()
            .flatten()
            .unwrap_or(Value::Null),
    )
}
