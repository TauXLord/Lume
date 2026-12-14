//! Private directory. The guest socket never accepts a password or session token.
use crate::room::{matches, secret};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use axum::{Json, extract::State, http::HeaderMap};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use ring::signature::{self, Ed25519KeyPair, KeyPair};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
fn hash(s: &str) -> String {
    B64.encode(Sha256::digest(s.as_bytes()))
}
fn password(s: &str) -> Result<String> {
    if !(10..=256).contains(&s.len()) {
        return Err("Use entre 10 e 256 bytes na senha.".into());
    }
    let salt = SaltString::encode_b64(secret().as_bytes()).map_err(|_| "Sal inválido")?;
    Argon2::default()
        .hash_password(s.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|_| "Falha ao proteger senha".into())
}
fn valid(s: &str, h: &str) -> bool {
    PasswordHash::new(h).is_ok_and(|p| Argon2::default().verify_password(s.as_bytes(), &p).is_ok())
}
static DESKTOP_DATA: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
/// Keeps accounts next to the app preferences, in the "dados" folder the
/// Electron releases used. LUME_DATA still wins, for tests and servers.
pub fn init(data_dir: Option<&std::path::Path>) {
    if std::env::var_os("LUME_DATA").is_none()
        && let Some(dir) = data_dir
    {
        let _ = DESKTOP_DATA.set(dir.join("dados"));
    }
}
pub fn path() -> PathBuf {
    if let Some(path) = DESKTOP_DATA.get() {
        return path.clone();
    }
    std::env::var_os("LUME_DATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let home = std::env::var_os("APPDATA")
                .or_else(|| std::env::var_os("HOME"))
                .expect("Configure LUME_DATA");
            PathBuf::from(home).join(".lume")
        })
}
pub fn open() -> Result<Connection> {
    let dir = path();
    let mut builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(&dir)?;
    let db = Connection::open(dir.join("lume.sqlite3"))?;
    db.busy_timeout(Duration::from_secs(3))?;
    db.execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;")?;
    let version: i32 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version > 1 {
        return Err("Banco de uma versão posterior".into());
    }
    if version == 0 {
        db.execute_batch(include_str!("migration.sql"))?;
    }
    Ok(db)
}
pub fn backup() -> Result<()> {
    let db = open()?;
    let target = path().join(format!("backup-{}.sqlite3", secret()));
    db.backup(rusqlite::MAIN_DB, &target, None)?;
    let check: String =
        Connection::open(&target)?.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if check != "ok" {
        return Err("Backup inválido".into());
    }
    println!("{}", target.display());
    Ok(())
}
pub fn verify(id: &str, proof: &str, challenge: &str) -> bool {
    let (Ok(pk), Ok(sig)) = (B64.decode(id), B64.decode(proof)) else {
        return false;
    };
    B64.encode(&pk) == id
        && signature::UnparsedPublicKey::new(&signature::ED25519, pk)
            .verify(challenge.as_bytes(), &sig)
            .is_ok()
}
fn field<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
fn rows(db: &Connection, query: &str, id: &str) -> Result<Vec<Value>> {
    let mut stmt = db.prepare(query)?;
    let list = stmt
        .query_map([id], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(list
        .iter()
        .map(|s| serde_json::from_str(s))
        .collect::<serde_json::Result<_>>()?)
}
pub fn request(db: &mut Connection, v: &Value) -> Result<Value> {
    let op = field(v, "op");
    let user = field(v, "user").trim().to_ascii_lowercase();
    let pass = field(v, "password");
    let mut token = field(v, "token").to_owned();
    let mut result = json!({});
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    tx.execute("DELETE FROM sessions WHERE expires<=unixepoch()", [])?;
    if matches!(op, "register" | "login" | "recover") {
        if !(2..=22).contains(&user.len())
            || !user
                .bytes()
                .all(|x| x.is_ascii_lowercase() || x.is_ascii_digit() || b"._-".contains(&x))
        {
            return Err("Usuário inválido".into());
        }
        let id = if op == "register" {
            let key = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new())
                .map_err(|_| "Entropia")?;
            let id = B64.encode(
                Ed25519KeyPair::from_pkcs8(key.as_ref())
                    .map_err(|_| "Chave")?
                    .public_key(),
            );
            let recovery = secret();
            tx.execute(
                "INSERT INTO accounts(id,user,hash,seed,recovery) VALUES(?,?,?,?,?)",
                params![id, user, password(pass)?, key.as_ref(), hash(&recovery)],
            )?;
            result["recovery"] = json!(recovery);
            id
        } else {
            let (id, h, recovery): (String, String, String) = tx.query_row(
                "SELECT id,hash,recovery FROM accounts WHERE user=?",
                [&user],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            if op == "recover" {
                if !matches(&recovery, &hash(field(v, "recovery"))) {
                    return Err("Credenciais inválidas".into());
                }
                let new = secret();
                tx.execute(
                    "UPDATE accounts SET hash=?, recovery=? WHERE id=?",
                    params![password(pass)?, hash(&new), id],
                )?;
                tx.execute("DELETE FROM sessions WHERE owner=?", [&id])?;
                result["recovery"] = json!(new);
            } else if !valid(pass, &h) {
                return Err("Credenciais inválidas".into());
            }
            id
        };
        token = secret();
        tx.execute(
            "INSERT INTO sessions(id,digest,owner,device) VALUES(?,?,?,?)",
            params![secret(), hash(&token), id, device(field(v, "device"))],
        )?;
        result["token"] = json!(token);
    }
    let (id, sid): (String, String) = tx
        .query_row(
            "SELECT owner,id FROM sessions WHERE digest=?",
            [hash(&token)],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or("Sessão expirada")?;
    match op {
        "delete" => {
            let h: String =
                tx.query_row("SELECT hash FROM accounts WHERE id=?", [&id], |r| r.get(0))?;
            if !valid(pass, &h) {
                return Err("Credenciais inválidas".into());
            }
            tx.execute("DELETE FROM accounts WHERE id=?", [&id])?;
            tx.execute("DELETE FROM policies WHERE scope=?", [&id])?;
        }
        "logout" | "revoke" => {
            tx.execute(
                "DELETE FROM sessions WHERE owner=? AND id=?",
                params![
                    id,
                    if op == "logout" {
                        &sid
                    } else {
                        field(v, "session")
                    }
                ],
            )?;
        }
        "sign" => {
            let challenge = field(v, "challenge");
            if !challenge.starts_with("lume-join-v1|") || challenge.len() > 600 {
                return Err("Desafio inválido".into());
            }
            let key: Vec<u8> =
                tx.query_row("SELECT seed FROM accounts WHERE id=?", [&id], |r| r.get(0))?;
            let pair = Ed25519KeyPair::from_pkcs8(&key).map_err(|_| "Chave")?;
            result = json!({"id":id,"proof":B64.encode(pair.sign(challenge.as_bytes()))});
        }
        "save" => {
            if !v["profile"].is_object() || v["profile"].to_string().len() > 24576 {
                return Err("Perfil inválido".into());
            }
            tx.execute(
                "UPDATE accounts SET profile=? WHERE id=?",
                params![v["profile"].to_string(), id],
            )?;
        }
        "friend" | "accept" | "block" | "remove" | "unblock" => {
            let other = field(v, "other");
            if other == id || B64.decode(other).map_or(true, |b| b.len() != 32) {
                return Err("ID inválido".into());
            }
            let state = match op {
                "block" => "blocked",
                "friend" => "pending",
                "accept" => "friend",
                _ => "",
            };
            let before: String = tx
                .query_row(
                    "SELECT state FROM contacts WHERE owner=? AND other=?",
                    params![id, other],
                    |r| r.get(0),
                )
                .optional()?
                .unwrap_or_default();
            if (before == "blocked" && op != "unblock")
                || (op == "accept" && before != "incoming")
                || (op == "friend" && !before.is_empty())
            {
                return Err("Ação inválida".into());
            }
            let remote: Option<String> = tx
                .query_row(
                    "SELECT state FROM contacts WHERE owner=? AND other=?",
                    params![other, id],
                    |r| r.get(0),
                )
                .optional()?;
            if remote.as_deref() == Some("blocked") && op == "friend" {
                return Err("Indisponível".into());
            }
            tx.execute("DELETE FROM contacts WHERE (owner=?1 AND other=?2) OR (owner=?2 AND other=?1 AND state!='blocked')",params![id,other])?;
            if !state.is_empty() {
                tx.execute(
                    "INSERT INTO contacts VALUES(?,?,?)",
                    params![id, other, state],
                )?;
                if op == "friend" || op == "accept" {
                    tx.execute(
                        "INSERT INTO contacts VALUES(?,?,?)",
                        params![other, id, if op == "friend" { "incoming" } else { state }],
                    )?;
                }
            }
        }
        "register" | "login" | "recover" | "me" => {}
        _ => return Err("Operação inválida".into()),
    }
    if !matches!(op, "sign" | "delete" | "logout" | "save") {
        tx.execute("UPDATE sessions SET seen=unixepoch() WHERE id=?", [&sid])?;
        let (user, profile, created): (String, String, i64) = tx.query_row(
            "SELECT user,profile,created FROM accounts WHERE id=?",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        let sessions = rows(
            &tx,
            "SELECT json_object('id',id,'device',device,'seen',seen) FROM sessions WHERE owner=? ORDER BY seen DESC",
            &id,
        )?;
        let friends = rows(
            &tx,
            "SELECT json_object('id',a.id,'user',a.user,'state',c.state,'online', c.state='friend' AND EXISTS(SELECT 1 FROM sessions s WHERE s.owner=a.id AND s.seen>unixepoch()-75 AND s.expires>unixepoch()),'profile',CASE WHEN c.state='friend' AND coalesce(json_extract(a.profile,'$.private'),0)=0 THEN json_object('name',json_extract(a.profile,'$.name'),'bio',json_extract(a.profile,'$.bio'),'avatar',json_extract(a.profile,'$.avatar'),'note',json_extract(a.profile,'$.note')) END) FROM contacts c JOIN accounts a ON a.id=c.other WHERE c.owner=?",
            &id,
        )?;
        result["account"] = json!({"id":id,"user":user,"created":created,"profile":serde_json::from_str::<Value>(&profile)?,"session":sid,"sessions":sessions,"friends":friends});
    }
    tx.commit()?;
    Ok(result)
}
pub fn device(s: &str) -> &str {
    match s {
        "desktop" | "laptop" | "phone" | "tablet" | "browser" | "multiple" => s,
        _ => "unknown",
    }
}
#[derive(Clone)]
pub struct Directory(
    pub Arc<Mutex<(Instant, u32)>>,
    pub Arc<tokio::sync::Semaphore>,
);
impl Directory {
    pub fn new() -> Self {
        Self(
            Arc::new(Mutex::new((Instant::now(), 0))),
            Arc::new(tokio::sync::Semaphore::new(4)),
        )
    }
    pub async fn respond(&self, v: Value) -> Json<Value> {
        if matches!(field(&v, "op"), "register" | "login" | "recover" | "delete") {
            let mut rate = self.0.lock().unwrap();
            if rate.0.elapsed() > Duration::from_secs(60) {
                *rate = (Instant::now(), 0)
            }
            rate.1 += 1;
            if rate.1 > 20 {
                return Json(json!({"error":"Muitas tentativas. Aguarde um minuto."}));
            }
        }
        let Ok(slot) = self.1.clone().try_acquire_owned() else {
            return Json(json!({"error":"Tente novamente."}));
        };
        tokio::task::spawn_blocking(move||{
 let _slot=slot;
 Json(match open().and_then(|mut db|request(&mut db,&v)){
 Ok(data)=>data,Err(e) if e.to_string()=="Sessão expirada"=> json!({"expired":true,"error":"Sessão expirada."}),
 Err(_)=>json!({"error":"Não foi possível concluir. Confira o usuário, a senha e a operação."})
 })
 }).await.unwrap_or(Json(json!({"error":"Banco indisponível."})))
    }
}
pub async fn local(
    State(e): State<crate::server::Endpoint>,
    headers: HeaderMap,
    Json(v): Json<Value>,
) -> Json<Value> {
    if !e.admin
        || !matches(
            &e.server.key,
            headers
                .get("x-lume")
                .and_then(|s| s.to_str().ok())
                .unwrap_or(""),
        )
    {
        return Json(json!({"error":"Acesso recusado."}));
    }
    e.server.directory.respond(v).await
}
pub async fn serve() -> std::io::Result<()> {
    let router=axum::Router::new().route("/account",axum::routing::post(|State(d):State<Directory>,Json(v):Json<Value>|async move{d.respond(v).await})).layer(axum::extract::DefaultBodyLimit::max(32768)).with_state(Directory::new());
    axum::serve(
        tokio::net::TcpListener::bind("127.0.0.1:9771").await?,
        router,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identity_lifecycle() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        db.execute_batch(include_str!("migration.sql")).unwrap();
        let mut call = |v| request(&mut db, &v);
        let a = call(json!({"op":"register","user":"ana","password":"test-passphrase"})).unwrap();
        let id = &a["account"]["id"];
        let t = &a["token"];
        let challenge = "lume-join-v1|example|one";
        let proof = call(json!({"op":"sign","token":t,"challenge":challenge})).unwrap();
        assert!(verify(
            id.as_str().unwrap(),
            field(&proof, "proof"),
            challenge
        ));
        assert!(!verify(
            id.as_str().unwrap(),
            field(&proof, "proof"),
            "replay"
        ));
        let b = call(json!({"op":"register","user":"bia","password":"other-passphrase"})).unwrap();
        call(json!({"op":"friend","token":t,"other":b["account"]["id"]})).unwrap();
        assert!(call(json!({"op":"accept","token":t,"other":b["account"]["id"]})).is_err());
        call(json!({"op":"accept","token":b["token"],"other":id})).unwrap();
        let login = call(json!({"op":"login","user":"ana","password":"test-passphrase"})).unwrap();
        assert_eq!(login["account"]["friends"][0]["state"], "friend");
        assert_eq!(login["account"]["sessions"].as_array().unwrap().len(), 2);
        call(json!({"op":"revoke","token":login["token"],"session":a["account"]["session"]}))
            .unwrap();
        assert!(call(json!({"op":"me","token":t})).is_err());
        let r = call(
            json!({"op":"recover","user":"ana","password":"new-password","recovery":a["recovery"]}),
        )
        .unwrap();
        assert_eq!(*id, r["account"]["id"]);
        assert!(call(json!({"op":"me","token":login["token"]})).is_err());
        assert!(call(json!({"op":"recover","user":"ana","password":"new-password","recovery":a["recovery"]})).is_err());
        call(json!({"op":"delete","token":r["token"],"password":"new-password"})).unwrap();
        assert!(call(json!({"op":"me","token":r["token"]})).is_err());
    }
}
