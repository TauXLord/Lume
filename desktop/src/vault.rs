//! Saved sign-in in the system keychain: Credential Manager on Windows,
//! Keychain on macOS, Secret Service on Linux. Only the 48-hex session token
//! is kept, tied to the account directory it belongs to.
use serde_json::{Value, json};

const SERVICE: &str = "app.lume.desktop";
const USER: &str = "session-v3";

fn valid(token: &str) -> bool {
    token.len() == 48 && token.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn directory() -> String {
    std::env::var("LUME_DIRECTORY").unwrap_or_default()
}

/// {op:"read"} returns the token or null. {op:"write",token} returns true
/// when saved. {op:"remove"} forgets it.
pub fn call(args: &Value) -> Result<Value, String> {
    let entry = keyring::Entry::new(SERVICE, USER);
    match args["op"].as_str() {
        Some("read") => Ok(entry
            .and_then(|e| e.get_password())
            .ok()
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            .filter(|v| v["directory"] == directory())
            .and_then(|v| v["token"].as_str().filter(|t| valid(t)).map(|t| json!(t)))
            .unwrap_or(Value::Null)),
        Some("write") => {
            let token = args["token"].as_str().filter(|t| valid(t)).ok_or("Sessão inválida.")?;
            let data = json!({"token": token, "directory": directory()}).to_string();
            Ok(json!(entry.and_then(|e| e.set_password(&data)).is_ok()))
        }
        Some("remove") => {
            if let Ok(e) = entry {
                let _ = e.delete_credential();
            }
            Ok(Value::Null)
        }
        _ => Err("Operação inválida.".into()),
    }
}
