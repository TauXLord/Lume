use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Policy {
    pub name: String,
    pub image: String,
    pub mode: Mode,
    pub limit: usize,
    pub locked: bool,
    pub roles: BTreeMap<String, u8>,
    pub bans: BTreeSet<String>,
    pub restrictions: BTreeMap<String, u8>,
}
#[derive(Serialize, Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    #[default]
    Approval,
    Auto,
    Friends,
    Invite,
    Restricted,
}
impl Policy {
    pub fn load(scope: &str) -> Option<Self> {
        if scope.is_empty() {
            return Some(Self::default());
        }
        let s: Option<String> = crate::accounts::open()
            .ok()?
            .query_row("SELECT body FROM policies WHERE scope=?", [scope], |r| {
                r.get(0)
            })
            .optional()
            .ok()?;
        match s {
            Some(raw) => serde_json::from_str(&raw).ok(),
            None => Some(Self::default()),
        }
    }
    pub fn save(&self, scope: &str) -> bool {
        if scope.is_empty() {
            return true;
        }
        let Ok(db) = crate::accounts::open() else {
            return false;
        };
        db.execute(
            "INSERT OR REPLACE INTO policies VALUES(?,?)",
            params![scope, serde_json::to_string(self).unwrap()],
        )
        .is_ok()
    }
    pub fn role(&self, scope: &str, uid: &str, host: bool) -> u8 {
        if host && scope.is_empty() {
            return 4;
        }
        if uid.is_empty() {
            return 0;
        }
        self.roles
            .get(uid)
            .copied()
            .unwrap_or(if uid == scope { 4 } else { 1 })
    }
}
pub fn code() -> String {
    use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
    let mut bytes = [0; 12];
    getrandom::fill(&mut bytes).expect("Sem entropia");
    URL_SAFE_NO_PAD.encode(bytes)
}
