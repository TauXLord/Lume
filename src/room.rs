use crate::policy::{Mode, Policy, code};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap},
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;
use axum::extract::ws::Utf8Bytes;
use tokio::sync::mpsc::Sender;
/// Outgoing text frames. Utf8Bytes is reference counted, so a broadcast is
/// serialized once and shared by every recipient instead of copied.
pub type Mail = Sender<Utf8Bytes>;
pub const GRACE: Duration = Duration::from_secs(32);
pub fn secret() -> String {
    let mut b = [0; 24];
    getrandom::fill(&mut b).expect("Sem entropia");
    b.iter().map(|x| format!("{x:02x}")).collect()
}
pub fn matches(k: &str, s: &str) -> bool {
    !k.is_empty() && bool::from(k.as_bytes().ct_eq(s.as_bytes()))
}
pub fn clean_name(s: &str) -> Option<String> {
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    (!s.is_empty()
        && s.chars().count() <= 26
        && s.chars()
            .all(|c| c.is_alphanumeric() || " ._-'".contains(c)))
    .then_some(s)
}
fn clean_text(t: &str, n: usize) -> bool {
    t.chars().count() <= n
        && !t
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
}
fn avatar_ok(s: &str) -> bool {
    if s.is_empty() {
        return true;
    }
    jpeg_ok(s,128,12288)
}
fn jpeg_ok(s: &str, side: u16, maximum: usize) -> bool {
    if s.len() > maximum {
        return false;
    }
    let Some(b) = s
        .strip_prefix("data:image/jpeg;base64,")
        .and_then(|s| STANDARD.decode(s).ok())
    else {
        return false;
    };
    if !b.starts_with(&[255, 216]) || !b.ends_with(&[255, 217]) {
        return false;
    }
    // Baseline JPEG only. Check dimensions before sending a thumbnail to other clients.
    let mut i = 2;
    while i + 9 < b.len() && b[i] == 255 {
        let len = u16::from_be_bytes([b[i + 2], b[i + 3]]) as usize;
        if len < 2 || i + 2 + len > b.len() {
            return false;
        }
        match b[i + 1] {
            192 => {
                return len >= 8
                    && (1..=side).contains(&u16::from_be_bytes([b[i + 5], b[i + 6]]))
                    && (1..=side).contains(&u16::from_be_bytes([b[i + 7], b[i + 8]]));
            }
            219 | 196 | 224..=239 | 254 => i += 2 + len,
            _ => return false,
        }
    }
    false
}
fn valid_signal(v: &Value, from: u32, to: u32) -> bool {
    if v.as_object().is_none_or(|m| m.len() != 1) {
        return false;
    }
    if let Some(d) = v.get("description") {
        let Some(s) = d["sdp"].as_str() else {
            return false;
        };
        return d["type"] == if from < to { "offer" } else { "answer" }
            && s.len() <= 27000
            && s.starts_with("v=0")
            && s.contains("a=fingerprint:sha-256 ")
            && matches!(
                s.lines()
                    .filter_map(|l| l.strip_prefix("m="))
                    .map(|l| l.split(' ').next().unwrap_or(""))
                    .collect::<Vec<_>>()
                    .as_slice(),
                ["video", "audio", "audio"] | ["video", "audio", "audio", "video"]
            )
            && s.lines()
                .filter(|l| l.starts_with("m="))
                .all(|l| l.contains("UDP/TLS/RTP/SAVPF"));
    }
    let c = &v["candidate"];
    c.as_object().is_some_and(|x| x.len() <= 6)
        && c["candidate"]
            .as_str()
            .is_some_and(|s| clean_text(s, 1024) && (s.is_empty() || s.starts_with("candidate:")))
        && (c["sdpMid"].is_null() || c["sdpMid"].as_str().is_some_and(|s| clean_text(s, 24)))
        && (c["sdpMLineIndex"].is_null() || c["sdpMLineIndex"].as_u64().is_some_and(|i| i < 4))
}
#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "camelCase", deny_unknown_fields)]
pub enum Event {
    Preview {
        image: String,
        #[serde(default)]
        public: bool,
    },
    Admit {
        id: u32,
    },
    Remove {
        id: u32,
    },
    Lock {
        on: bool,
    },
    Rotate,
    Invitation {
        alias: String,
        minutes: u32,
        uses: u32,
    },
    Configure {
        name: String,
        image: String,
        mode: Mode,
        limit: usize,
    },
    Role {
        id: u32,
        role: u8,
    },
    Ban {
        id: u32,
    },
    Unban {
        uid: String,
    },
    Restrict {
        id: u32,
        mask: u8,
    },
    Erase {
        message: u64,
    },
    Camera {
        on: bool,
    },
    Signal {
        to: u32,
        data: Value,
    },
    Retry {
        to: u32,
    },
    Chat {
        text: String,
    },
    Mic {
        on: bool,
    },
    Share {
        on: bool,
    },
    Stop {
        id: u32,
    },
    Leave,
    Watch {
        to: u32,
        level: u8,
    },
    Profile {
        user: String,
        name: String,
        status: String,
        note: String,
        avatar: String,
        #[serde(default)]
        bio: String,
        #[serde(default)]
        device: String,
    },
}
fn push(tx: &Mail, v: Value) {
    let _ = tx.try_send(v.to_string().into());
}
struct Preview {
    data: String,
    created: Instant,
    public: Option<String>,
}
impl Preview {
    fn fresh(&self) -> bool {
        self.created.elapsed() < Duration::from_secs(150)
    }
}
struct Person {
    preview: Option<Preview>,
    last_preview: Option<Instant>,
    uid: String,
    bio: String,
    device: String,
    camera: bool,
    mask: u8,
    role: u8,
    name: String,
    username: String,
    note: String,
    status: String,
    avatar: String,
    tx: Option<Mail>,
    pin: String,
    since: Instant,
    token: String,
    rev: u32,
    mic: bool,
    screen: bool,
    last_chat: Option<Instant>,
    last_edit: Option<Instant>,
}
impl Person {
    fn new(name: String, tx: Mail) -> Self {
        let mut bytes = [0u8; 4];
        getrandom::fill(&mut bytes).expect("Sem entropia");
        Self {
            preview: None,
            last_preview: None,
            uid: String::new(),
            bio: String::new(),
            device: String::new(),
            camera: false,
            mask: 0,
            role: 0,
            name,
            username: String::new(),
            status: "online".into(),
            note: String::new(),
            avatar: String::new(),
            tx: Some(tx),
            pin: format!("{:06}", u32::from_le_bytes(bytes) % 1000000),
            since: Instant::now(),
            token: secret(),
            rev: 0,
            mic: false,
            screen: false,
            last_chat: None,
            last_edit: None,
        }
    }
    fn send(&self, v: Value) {
        if let Some(tx) = &self.tx {
            push(tx, v)
        }
    }
    fn profile(&self, id: u32) -> Value {
        json!({"t":"profile","id":id,"user":self.username,"name":self.name,"status":self.status,"note":self.note,"avatar":self.avatar,"device":self.device,"bio":self.bio})
    }
}
pub struct Room {
    policy: Policy,
    scope: String,
    max: usize,
    friends: Vec<String>,
    blocked: Vec<String>,
    until: Option<Instant>,
    uses: Option<u32>,
    failures: (Instant, u32),
    serial: u64,
    users: BTreeMap<u32, Person>,
    waiting: BTreeMap<u32, Person>,
    views: HashMap<(u32, u32), u8>,
    retries: HashMap<(u32, u32), Instant>,
    locked: bool,
    limit: usize,
    next: u32,
    invitation: String,
    pub origin: String,
    ice: Value,
    pin: Option<String>,
    pub ended: bool,
}
impl Room {
    pub fn new(
        name: String,
        tx: Mail,
        origin: String,
        ice: Value,
        pin: Option<String>,
        limit: usize,
    ) -> Self {
        let mut r = Self {
            users: BTreeMap::new(),
            waiting: BTreeMap::new(),
            views: HashMap::new(),
            retries: HashMap::new(),
            locked: false,
            limit,
            next: 1,
            invitation: code(),
            policy: Policy::default(),
            scope: String::new(),
            max: limit,
            friends: vec![],
            blocked: vec![],
            until: None,
            uses: None,
            failures: (Instant::now(), 0),
            serial: 0,
            origin,
            ice,
            pin,
            ended: false,
        };
        r.users.insert(0, Person::new(name, tx));
        r.users.get_mut(&0).unwrap().role = 4;
        r
    }
    pub fn setup(&mut self, scope: String, friends: Vec<String>, blocked: Vec<String>) -> bool {
        let Some(policy) = Policy::load(&scope) else {
            return false;
        };
        self.policy = policy;
        self.scope = scope.clone();
        self.friends = friends;
        self.blocked = blocked;
        self.users.get_mut(&0).unwrap().uid = scope;
        self.refresh();
        self.welcome(0);
        self.invite();
        self.roster();
        true
    }
    fn refresh(&mut self) {
        self.locked = self.policy.locked;
        if self.locked && let Some(pic) = self.users.get_mut(&0).and_then(|p| p.preview.as_mut()) {
            pic.public = None;
        }
        self.limit = if self.policy.limit == 0 {
            self.max
        } else {
            self.policy.limit.clamp(2, self.max)
        };
        for (&id, u) in &mut self.users {
            u.role = self.policy.role(&self.scope, &u.uid, id == 0);
            u.mask = self
                .policy
                .restrictions
                .get(&u.uid)
                .copied()
                .unwrap_or(u.mask);
            if u.mask & 1 != 0 {
                u.mic = false
            }
            if u.mask & 2 != 0 {
                u.preview = None;
                u.screen = false;
                self.views.retain(|&(_, b), _| b != id)
            }
            if u.mask & 4 != 0 {
                u.camera = false
            }
        }
    }
    fn commit(&mut self, actor: u32, next: Policy) {
        if !next.save(&self.scope) {
            self.send(
                actor,
                json!({"t":"notice","msg":"Falha ao gravar a política."}),
            );
            return;
        }
        self.policy = next;
        self.refresh();
        self.publish_policy();
        self.roster();
        self.queue();
    }
    fn manage(&self, actor: u32, target: u32) -> bool {
        let role = self.users[&actor].role;
        role >= 2
            && target != 0
            && self
                .users
                .get(&target)
                .or_else(|| self.waiting.get(&target))
                .is_some_and(|u| u.role < role)
    }
    fn managers(&self, role: u8, msg: Value) {
        for u in self.users.values().filter(|u| u.role >= role) {
            u.send(msg.clone())
        }
    }
    pub fn summary(&self) -> Value {
        json!({"name":self.policy.name,"mode":self.policy.mode,"locked":self.locked,"count":self.users.len(),"limit":self.limit})
    }
    fn invite(&self) {
        let pin = self
            .pin
            .as_ref()
            .map(|s| format!("&p={s}"))
            .unwrap_or_default();
        self.managers(
            3,
            json!({"t":"invite","url":format!("{}/#i={}{}",self.origin,self.invitation,pin)}),
        )
    }
    fn welcome(&self, id: u32) {
        let me = &self.users[&id];
        me.send(json!({"t":"welcome","previews":true,"id":id,"resume":me.token,"local":self.origin.starts_with("http://"),"lan":self.pin.is_some(),"limit":self.limit,"ice":self.ice}));
        me.send(json!({"t":"roomImage","image":self.policy.image}));
        if me.role >= 3 {
            me.send(json!({"t":"policy","bans":self.policy.bans,"max":self.max,"image":self.policy.image}));
        }
        for (&pid, u) in &self.users {
            if let Some(pic) = u.preview.as_ref().filter(|pic| pic.fresh()) {
                me.send(json!({"t":"preview","id":pid,"image":pic.data,"ttl":150-pic.created.elapsed().as_secs()}));
            }
            if !u.username.is_empty() {
                me.send(u.profile(pid))
            }
        }
    }
    fn send(&self, id: u32, v: Value) {
        if let Some(p) = self.users.get(&id) {
            p.send(v)
        }
    }
    fn all(&self, v: Value) {
        let s = Utf8Bytes::from(v.to_string());
        for u in self.users.values() {
            if let Some(tx) = &u.tx {
                let _ = tx.try_send(s.clone());
            }
        }
    }
    fn roster(&self) {
        let users:Vec<_>=self.users.iter().map(|(&id,u)|json!({"id":id,"name":u.name,"mic":u.mic,"screen":u.screen,"camera":u.camera,"uid":u.uid,"mask":u.mask,"role":u.role,"active":u.tx.is_some(),"rev":u.rev})).collect();
        self.all(json!({"t":"state","locked":self.locked,"users":users,"limit":self.limit,"mode":self.policy.mode,"name":self.policy.name}));
    }
    fn publish_policy(&self) {
        self.all(json!({"t":"roomImage","image":self.policy.image}));
        self.managers(
            3,
            json!({"t":"policy","bans":self.policy.bans,"max":self.max,"image":self.policy.image}),
        )
    }
    fn queue(&self) {
        let people: Vec<_> = self
            .waiting
            .iter()
            .map(|(&id, p)| json!({"id":id,"name":p.name,"pin":p.pin,"uid":p.uid}))
            .collect();
        self.managers(2, json!({"t":"queue","people":people}));
    }
    #[cfg(test)]
    fn request(&mut self, key: &str, name: String, tx: Mail) -> Result<(u32, u32), &'static str> {
        self.join(key, name, tx, String::new())
    }
    pub fn join(
        &mut self,
        key: &str,
        name: String,
        tx: Mail,
        uid: String,
    ) -> Result<(u32, u32), &'static str> {
        if self.failures.0.elapsed() > Duration::from_secs(30) {
            self.failures = (Instant::now(), 0)
        }
        if self.failures.1 >= 40 {
            return Err("Muitas tentativas. Aguarde.");
        }
        if self.ended
            || !matches(&self.invitation, key)
            || self.until.is_some_and(|t| Instant::now() >= t)
            || self.uses == Some(0)
        {
            self.failures.1 += 1;
            return Err("Convite inválido ou expirado.");
        }
        if self.policy.bans.contains(&uid)
            || self.blocked.contains(&uid)
            || (!uid.is_empty()
                && self
                    .users
                    .values()
                    .chain(self.waiting.values())
                    .any(|p| p.uid == uid))
        {
            return Err("Acesso recusado ou conta já presente.");
        }
        let authorized = self.policy.roles.get(&uid).is_some_and(|r| *r >= 1);
        let auto = match self.policy.mode {
            Mode::Restricted if !authorized => return Err("Acesso restrito."),
            Mode::Friends => self.friends.contains(&uid),
            Mode::Invite if uid.is_empty() => return Err("Este convite exige uma conta."),
            Mode::Approval => false,
            _ => true,
        };
        if self.locked || self.users[&0].tx.is_none() {
            return Err("Sala trancada ou anfitrião reconectando.");
        }
        if self.users.len() >= self.limit || self.waiting.len() >= self.limit.clamp(8, 32) {
            return Err("A sala ou a fila está cheia.");
        }
        if self
            .users
            .values()
            .chain(self.waiting.values())
            .any(|p| p.name.to_lowercase() == name.to_lowercase())
        {
            return Err("Esse nome já está em uso. Escolha outro.");
        }
        let id = self.next;
        self.next += 1;
        let mut p = Person::new(name, tx);
        p.role = self.policy.role(&self.scope, &uid, false);
        p.mask = self.policy.restrictions.get(&uid).copied().unwrap_or(0);
        p.uid = uid;
        if auto {
            self.accept(id, p);
            return Ok((id, 0));
        }
        p.send(json!({"t":"pending","pin":p.pin}));
        self.waiting.insert(id, p);
        self.queue();
        Ok((id, 0))
    }
    fn accept(&mut self, id: u32, p: Person) {
        if self.uses == Some(0) || self.until.is_some_and(|t| Instant::now() >= t) {
            p.send(json!({"t":"end","reason":"Convite expirado."}));
            return;
        }
        if let Some(n) = &mut self.uses {
            *n -= 1
        }
        self.users.insert(id, p);
        self.welcome(id);
        self.roster();
        if self.users[&id].role >= 2 {
            self.queue()
        }
        if self.users[&id].role >= 3 {
            self.invite()
        }
    }
    pub fn resume(
        &mut self,
        id: u32,
        token: &str,
        tx: Mail,
        admin: bool,
    ) -> Result<(u32, u32), &'static str> {
        let err = "Prazo de reconexão encerrado ou sessão revogada.";
        let p = self.users.get_mut(&id).ok_or(err)?;
        if self.ended
            || (id == 0) != admin
            || !matches(&p.token, token)
            || (p.tx.is_none() && p.since.elapsed() > GRACE)
        {
            return Err(err);
        }
        p.rev += 1;
        let rev = p.rev;
        p.tx = Some(tx);
        p.mic = false;
        p.preview = None;
        p.screen = false;
        p.camera = false;
        p.token = secret();
        self.forget(id);
        self.welcome(id);
        if self.users[&id].role >= 2 {
            self.invite();
            self.queue()
        }
        self.roster();
        Ok((id, rev))
    }
    pub fn current(&self, id: u32, rev: u32) -> bool {
        !self.ended
            && self
                .users
                .get(&id)
                .or_else(|| self.waiting.get(&id))
                .is_some_and(|p| p.rev == rev && p.tx.is_some())
    }
    fn forget(&mut self, id: u32) {
        self.views.retain(|&(a, b), _| a != id && b != id);
        self.retries.retain(|&(a, b), _| a != id && b != id)
    }
    pub fn disconnect(&mut self, id: u32, rev: u32, final_leave: bool) {
        if !self.current(id, rev) {
            return;
        }
        if self.waiting.remove(&id).is_some() {
            self.queue();
            return;
        }
        if final_leave {
            self.remove(id, "Participação encerrada.");
            return;
        }
        let u = self.users.get_mut(&id).unwrap();
        u.tx = None;
        u.since = Instant::now();
        u.mic = false;
        u.preview = None;
        u.screen = false;
        u.camera = false;
        self.forget(id);
        self.roster();
    }
    pub fn sweep(&mut self) {
        for p in self.users.values_mut() {
            if p.preview.as_ref().is_some_and(|pic| !pic.fresh()) {
                p.preview = None;
            }
        }
        let expired: Vec<_> = self
            .users
            .iter()
            .filter(|(_, p)| p.tx.is_none() && p.since.elapsed() >= GRACE)
            .map(|(&id, _)| id)
            .collect();
        for id in expired {
            self.remove(id, "Conexão perdida.")
        }
        let old = self.waiting.len();
        self.waiting.retain(|_, p| {
            if p.since.elapsed() >= Duration::from_secs(120) {
                p.send(json!({"t":"end","reason":"O pedido expirou."}));
                false
            } else {
                true
            }
        });
        if old != self.waiting.len() {
            self.queue()
        }
    }
    fn clear_queue(&mut self) {
        for (_, p) in std::mem::take(&mut self.waiting) {
            p.send(json!({"t":"end","reason":"O anfitrião alterou o acesso. Peça outro convite."}));
        }
        self.queue()
    }
    fn remove(&mut self, id: u32, reason: &str) {
        if id == 0 {
            self.end("O anfitrião encerrou a sala.");
            return;
        }
        if let Some(p) = self.waiting.remove(&id) {
            p.send(json!({"t":"end","reason":reason}));
            self.queue()
        } else if let Some(p) = self.users.remove(&id) {
            p.send(json!({"t":"end","reason":reason}));
            self.forget(id);
            self.roster()
        }
    }
    pub fn end(&mut self, reason: &str) {
        self.ended = true;
        for p in self.users.values().chain(self.waiting.values()) {
            p.send(json!({"t":"end","reason":reason}));
        }
    }
    // Only the local host can opt in to a public image. The URL is independent
    // of the invitation and cannot authorize access to the room.
    pub fn public_frame(&self, key: &str) -> Option<Vec<u8>> {
        let host = self.users.get(&0)?;
        if self.ended || self.locked || !host.screen || host.tx.is_none() {
            return None;
        }
        let pic = host.preview.as_ref()?;
        if !pic.fresh() || !matches(pic.public.as_ref()?,key) {
            return None;
        }
        STANDARD.decode(pic.data.strip_prefix("data:image/jpeg;base64,")?).ok()
    }
    fn preview(&mut self, from: u32, image: String, public: bool) {
        let p = self.users.get_mut(&from).unwrap();
        if !p.screen || p.tx.is_none() || p.mask & 2 != 0 {
            return;
        }
        if image.is_empty() {
            if p.preview.take().is_some() {
                self.all(json!({"t":"preview","id":from,"image":""}));
            }
            return;
        }
        if p.last_preview.is_some_and(|at| at.elapsed() < Duration::from_secs(3))
            || !jpeg_ok(&image,384,24000) {
            return;
        }
        let expose = public && from == 0 && !self.locked && self.pin.is_none()
            && self.origin.starts_with("https://") && self.origin.ends_with(".trycloudflare.com");
        let token = expose.then(secret);
        let created = Instant::now();
        p.last_preview = Some(created);
        p.preview = Some(Preview { data: image.clone(), created, public: token.clone() });
        self.all(json!({"t":"preview","id":from,"image":image,"ttl":150}));
        if let Some(token) = token {
            self.send(from, json!({"t":"publicFrame","url":format!("{}/preview/{token}.jpg",self.origin)}));
        }
    }
    fn stop(&mut self, id: u32) {
        if let Some(p) = self.users.get_mut(&id) {
            p.preview = None;
            p.screen = false;
            self.views.retain(|&(_, b), _| id != b);
            self.roster()
        }
    }
    fn pair(&self, a: u32, b: u32) -> bool {
        a != b
            && self.users.get(&a).is_some_and(|p| p.tx.is_some())
            && self.users.get(&b).is_some_and(|p| p.tx.is_some())
    }
    fn want(&self, a: u32, b: u32) -> bool {
        (a < 4 && b < 4)
            || self.users[&a].camera
            || self.users[&b].camera
            || self.users[&a].mic
            || self.users[&b].mic
            || self.views.contains_key(&(a, b))
            || self.views.contains_key(&(b, a))
    }
    pub fn handle(&mut self, from: u32, ev: Event) -> bool {
        if matches!(ev, Event::Leave) || !self.users.contains_key(&from) {
            return false;
        }
        let actor = self.users[&from].role;
        let mask = self.users[&from].mask;
        match ev {
            Event::Preview { image, public } => self.preview(from, image, public),
            Event::Invitation {
                alias,
                minutes,
                uses,
            } if actor >= 3
                && alias.len() <= 20
                && alias
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
                && minutes <= 525600 =>
            {
                self.invitation = if alias.is_empty() {
                    code()
                } else {
                    format!("{alias}.{}", code())
                };
                self.uses = (uses > 0).then_some(uses);
                self.until = (minutes > 0)
                    .then(|| Instant::now() + Duration::from_secs(u64::from(minutes) * 60));
                self.clear_queue();
                self.invite()
            }
            Event::Configure {
                name,
                image,
                mode,
                limit,
            } if actor >= 3
                && (self.users.len().max(2)..=self.max).contains(&limit)
                && avatar_ok(&image)
                && clean_name(&name).is_some() =>
            {
                let mut next = self.policy.clone();
                next.name = name;
                next.image = image;
                next.mode = mode;
                next.limit = limit;
                self.clear_queue();
                self.commit(from, next)
            }
            Event::Role { id, role }
                if actor == 4
                    && role <= 4
                    && id != from
                    && self.users.get(&id).is_some_and(|p| !p.uid.is_empty()) =>
            {
                let mut next = self.policy.clone();
                if role == 4 {
                    if self.scope.is_empty() {
                        return true;
                    }
                    next.roles.insert(self.users[&from].uid.clone(), 3);
                }
                next.roles.insert(self.users[&id].uid.clone(), role);
                self.commit(from, next);
                self.invite()
            }
            Event::Ban { id } if self.manage(from, id) && self.users.contains_key(&id) => {
                let uid = self.users[&id].uid.clone();
                if uid.is_empty() {
                    return true;
                }
                let mut next = self.policy.clone();
                next.bans.insert(uid.clone());
                next.roles.remove(&uid);
                self.remove(id, "Banido da sala.");
                self.commit(from, next)
            }
            Event::Unban { uid } if actor >= 3 => {
                let mut next = self.policy.clone();
                next.bans.remove(&uid);
                self.commit(from, next)
            }
            Event::Restrict { id, mask }
                if mask <= 7 && self.manage(from, id) && self.users.contains_key(&id) =>
            {
                let mut next = self.policy.clone();
                let u = self.users.get_mut(&id).unwrap();
                if u.uid.is_empty() {
                    u.mask = mask
                } else {
                    next.restrictions.insert(u.uid.clone(), mask);
                }
                self.commit(from, next)
            }
            Event::Erase { message } if actor >= 2 => {
                self.all(json!({"t":"erase","message":message}))
            }
            Event::Camera { on } if mask & 4 == 0 => {
                self.users.get_mut(&from).unwrap().camera = on;
                self.roster()
            }

            Event::Admit { id } if actor >= 2 => {
                if self.locked || self.users.len() >= self.limit {
                    if self.waiting.contains_key(&id) {
                        self.remove(id, "Sala cheia ou trancada.")
                    }
                } else if let Some(p) = self.waiting.remove(&id) {
                    if p.since.elapsed() < Duration::from_secs(120) {
                        self.accept(id, p)
                    } else {
                        p.send(json!({"t":"end","reason":"Pedido expirado."}))
                    }
                    self.queue()
                }
            }
            Event::Remove { id }
                if self.manage(from, id) || actor >= 2 && self.waiting.contains_key(&id) =>
            {
                self.remove(id, "O anfitrião recusou ou encerrou sua participação.")
            }
            Event::Rotate if actor >= 3 => {
                self.invitation = code();
                self.until = None;
                self.uses = None;
                self.clear_queue();
                self.invite()
            }
            Event::Lock { on } if actor >= 2 => {
                let mut next = self.policy.clone();
                next.locked = on;
                self.commit(from, next);
                if self.locked {
                    self.clear_queue()
                }
            }
            Event::Stop { id } if self.manage(from, id) => self.stop(id),
            Event::Watch { to, level }
                if self.pair(from, to) && self.users[&to].screen && level <= 2 =>
            {
                let prev = self.views.get(&(from, to)).copied().unwrap_or(0);
                if prev != level {
                    if level == 0 {
                        self.views.remove(&(from, to));
                    } else {
                        self.views.insert((from, to), level);
                    }
                    self.send(to, json!({"t":"watch","id":from,"level":level}));
                    self.send(from, json!({"t":"view","id":to,"level":level}));
                }
            }
            Event::Signal { to, data }
                if self.pair(from, to) && self.want(from, to) && valid_signal(&data, from, to) =>
            {
                self.send(to, json!({"t":"signal","from":from,"data":data}))
            }
            Event::Retry { to } if self.pair(from, to) && self.want(from, to) => {
                let pair = (to.min(from), to.max(from));
                if self
                    .retries
                    .get(&pair)
                    .is_none_or(|at| at.elapsed() > Duration::from_secs(2))
                {
                    self.retries.insert(pair, Instant::now());
                    self.send(to, json!({"t":"retry","id":from}));
                    self.send(from, json!({"t":"retry","id":to}));
                }
            }
            Event::Mic { on } if mask & 1 == 0 && self.users[&from].mic != on => {
                self.users.get_mut(&from).unwrap().mic = on;
                self.roster()
            }
            Event::Share { on: true } if mask & 2 == 0 && !self.users[&from].screen => {
                self.users.get_mut(&from).unwrap().screen = true;
                self.roster()
            }
            Event::Share { on: false } if self.users[&from].screen => self.stop(from),
            Event::Chat { text } => {
                let t = text.trim();
                let p = self.users.get_mut(&from).unwrap();
                if !t.is_empty()
                    && clean_text(t, 500)
                    && p.last_chat
                        .is_none_or(|x| x.elapsed() > Duration::from_millis(300))
                {
                    p.last_chat = Some(Instant::now());
                    let name = p.name.clone();
                    self.serial += 1;
                    self.all(
                        json!({"t":"chat","message":self.serial,"id":from,"name":name,"text":t}),
                    );
                } else {
                    p.send(json!({"t":"notice","msg":"Mensagem inválida ou muito rápida."}))
                }
            }
            Event::Profile {
                user,
                name,
                status,
                note,
                avatar,
                bio,
                device,
            } => {
                let Some(display) = clean_name(&name) else {
                    return true;
                };
                if !(2..=22).contains(&user.len())
                    || !user
                        .chars()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "._-".contains(c))
                    || !matches!(status.as_str(), "online" | "away" | "busy")
                    || !clean_text(&note, 80)
                    || !clean_text(&bio, 240)
                    || !avatar_ok(&avatar)
                    || self.users.iter().any(|(&id, p)| {
                        id != from
                            && (p.name.to_lowercase() == display.to_lowercase()
                                || p.username == user)
                    })
                {
                    self.send(from,json!({"t":"notice","msg":"Perfil recusado. Confira a foto, o nome e o usuário exclusivo na sala."}));
                    return true;
                }
                let p = self.users.get_mut(&from).unwrap();
                if p.last_edit
                    .is_some_and(|v| v.elapsed() < Duration::from_millis(750))
                {
                    return true;
                }
                p.last_edit = Some(Instant::now());
                p.username = user;
                p.name = display;
                p.note = note;
                p.status = status;
                p.avatar = avatar;
                p.bio = bio;
                p.device = crate::accounts::device(&device).into();
                let msg = p.profile(from);
                self.all(msg);
                self.roster()
            }
            _ => (),
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn mail() -> Mail {
        tokio::sync::mpsc::channel(256).0
    }
    fn room() -> Room {
        Room::new(
            "Tau".into(),
            mail(),
            "http://127.0.0.1:3000".into(),
            json!([]),
            None,
            24,
        )
    }
    fn guest(r: &mut Room) -> u32 {
        let (id, _) = r
            .request(&r.invitation.clone(), format!("Amigo{}", r.next), mail())
            .unwrap();
        r.handle(0, Event::Admit { id });
        id
    }
    #[test]
    fn input() {
        assert_eq!(clean_name(" Gabriel   S. ").unwrap(), "Gabriel S.");
        assert!(clean_name("<img>").is_none());
        assert!(!clean_text("a\u{202e}bc", 80));
        assert!(!avatar_ok("data:image/svg+xml;base64,AAAA"));
        assert!(!valid_signal(
            &json!({"description":{"type":"offer","sdp":"v=0"}}),
            0,
            1
        ));
        assert!(!valid_signal(
            &json!({"candidate":{"candidate":"candidate:bad\n","sdpMLineIndex":8}}),
            1,
            0
        ));
        assert!(serde_json::from_str::<Event>(r#"{"t":"share","on":true,"id":0}"#).is_err());
    }
    #[test]
    fn preview_scope_and_expiry() {
        let mut r = room();
        r.origin = "https://sala.trycloudflare.com".into();
        let id=guest(&mut r);
        let jpeg = format!("data:image/jpeg;base64,{}",STANDARD.encode(
            [255u8,216,255,192,0,8,8,0,32,0,32,0,255,217]));
        let send = |room: &mut Room, who| {
            room.handle(who,Event::Preview{image:jpeg.clone(),public:true});
        };
        send(&mut r,0);
        assert!(r.users[&0].preview.is_none());
        r.handle(id,Event::Share{on:true});
        send(&mut r,id);
        assert!(r.users[&id].preview.as_ref().unwrap().public.is_none());
        r.handle(0,Event::Share{on:true});
        send(&mut r,0);
        let key=r.users[&0].preview.as_ref().unwrap().public.clone().unwrap();
        assert!(r.public_frame(&key).is_some());
        assert!(r.public_frame(&r.invitation).is_none());
        r.users.get_mut(&0).unwrap().preview.as_mut().unwrap().created -= Duration::from_secs(151);
        assert!(r.public_frame(&key).is_none());
        r.sweep();
        assert!(r.users[&0].preview.is_none());
        r.handle(id,Event::Share{on:false});
        assert!(r.users[&id].preview.is_none());
    }
    #[test]
    fn authorization() {
        let mut r = room();
        let id = guest(&mut r);
        let old = r.invitation.clone();
        r.handle(id, Event::Lock { on: true });
        r.handle(id, Event::Rotate);
        assert!(!r.locked);
        assert_eq!(old, r.invitation);
        let (other, _) = r.request(&old, "Ana".into(), mail()).unwrap();
        r.handle(id, Event::Admit { id: other });
        assert!(!r.users.contains_key(&other));
        r.handle(0, Event::Rotate);
        assert!(r.waiting.is_empty());
        assert!(r.request(&old, "Ana".into(), mail()).is_err());
    }
    #[test]
    fn subscriptions() {
        let mut r = room();
        let a = guest(&mut r);
        let b = guest(&mut r);
        for id in [a, b] {
            r.handle(id, Event::Share { on: true });
            r.handle(0, Event::Watch { to: id, level: 1 });
        }
        r.handle(a, Event::Stop { id: b });
        assert_eq!(r.views.len(), 2);
        r.handle(0, Event::Stop { id: a });
        assert!(r.users[&b].screen);
        assert_eq!(r.views.len(), 1);
        r.handle(0, Event::Watch { to: b, level: 0 });
        assert!(r.views.is_empty());
    }
    #[test]
    fn reconnect() {
        let mut r = room();
        let id = guest(&mut r);
        let token = r.users[&id].token.clone();
        r.handle(id, Event::Mic { on: true });
        r.handle(id, Event::Share { on: true });
        r.disconnect(id, 0, false);
        assert!(r.resume(id, &token, mail(), true).is_err());
        assert!(r.resume(id, &token, mail(), false).is_ok());
        assert!(!r.users[&id].mic && !r.users[&id].screen);
        r.disconnect(id, 0, true);
        assert!(r.current(id, 1));
        assert!(r.resume(id, &token, mail(), false).is_err());
        r.disconnect(0, 0, false);
        r.users.get_mut(&0).unwrap().since -= GRACE;
        r.sweep();
        assert!(r.ended);
    }
    #[test]
    fn idle_pairs() {
        let mut r = room();
        let mut id = 0;
        for _ in 0..6 {
            id = guest(&mut r)
        }
        assert!(!r.want(0, id));
        r.handle(id, Event::Mic { on: true });
        assert!(r.want(0, id));
        r.handle(id, Event::Mic { on: false });
        assert!(!r.want(0, id));
    }

    #[test]
    fn roles_limits_and_restrictions() {
        let mut r = room();
        let uid = "authenticated".to_string();
        let (id, _) = r
            .join(&r.invitation.clone(), "Kai".into(), mail(), uid.clone())
            .unwrap();
        r.handle(0, Event::Admit { id });
        r.handle(id, Event::Role { id, role: 4 });
        assert_eq!(r.users[&id].role, 1);
        r.handle(0, Event::Role { id, role: 2 });
        r.handle(id, Event::Lock { on: true });
        assert!(r.locked);
        r.handle(id, Event::Lock { on: false });
        r.handle(0, Event::Restrict { id, mask: 7 });
        r.handle(id, Event::Mic { on: true });
        r.handle(id, Event::Camera { on: true });
        r.handle(id, Event::Share { on: true });
        let u = &r.users[&id];
        assert!(!u.mic && !u.camera && !u.screen);
        r.handle(0, Event::Ban { id });
        assert!(
            r.join(&r.invitation.clone(), "Kai".into(), mail(), uid)
                .is_err()
        );
        r.policy.mode = Mode::Restricted;
        assert!(
            r.request(&r.invitation.clone(), "Desconhecido".into(), mail())
                .is_err()
        );
        r.policy.mode = Mode::Auto;
        r.handle(
            0,
            Event::Invitation {
                alias: "Draco".into(),
                minutes: 1,
                uses: 1,
            },
        );
        let code = r.invitation.clone();
        assert!(code.starts_with("Draco."));
        let (guest, _) = r.request(&code, "Bia".into(), mail()).unwrap();
        assert!(r.users.contains_key(&guest));
        assert!(r.request(&code, "Outra".into(), mail()).is_err());
        r.handle(0, Event::Rotate);
        r.until = Some(Instant::now());
        assert!(
            r.request(&r.invitation.clone(), "Ana".into(), mail())
                .is_err()
        );
    }
}
