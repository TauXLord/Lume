// Only talks to the local Discord IPC endpoint. No Discord account, token,
// arbitrary RPC operation or user-supplied text is accepted from the page.
use serde::Deserialize;
use serde_json::{Value, json};
use std::{io, time::{Duration, SystemTime, UNIX_EPOCH}};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    sync::watch,
    time::{Instant, sleep, timeout},
};

const DOWNLOAD: &str = "https://github.com/TauXLord/Lume/releases";
type Stream = Box<dyn Pipe>;
trait Pipe: AsyncRead + AsyncWrite + Send + Unpin {}
impl<T: AsyncRead + AsyncWrite + Send + Unpin> Pipe for T {}

#[derive(Deserialize,Clone,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct Presence {
    client_id: String,
    mode: String,
    participants: Option<u16>,
    start: u64,
    invite: Option<String>,
    preview: Option<String>,
}

pub(crate) fn default_id() -> String {
    std::env::var("LUME_DISCORD_APP_ID").ok()
        .or_else(|| option_env!("LUME_DISCORD_APP_ID").map(str::to_owned))
        .filter(|id| valid_id(id)).unwrap_or_else(||"1582104647492042813".to_owned())
}
fn valid_id(id: &str) -> bool {
    (17..=20).contains(&id.len()) && !id.starts_with('0')
        && id.bytes().all(|n| n.is_ascii_digit()) && id.parse::<u64>().is_ok()
}
fn valid_url(value: &str, image: bool) -> bool {
    let Some(url) = value.strip_prefix("https://") else { return false };
    let Some((host, tail)) = url.split_once('/') else { return false };
    let Some(label) = host.strip_suffix(".trycloudflare.com") else { return false };
    if label.is_empty() || label.len()>63 ||
        !label.bytes().all(|b| b.is_ascii_alphanumeric() || b==b'-') { return false; }
    if image {
        return tail.strip_prefix("preview/").and_then(|p|p.strip_suffix(".jpg"))
            .is_some_and(|p|p.len()==48 && p.bytes().all(|b|b.is_ascii_hexdigit()));
    }
    tail.strip_prefix("#i=").is_some_and(|invite| {
        let (alias, key)=invite.split_once('.').unwrap_or(("",invite));
        alias.len()<=20 && alias.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-')
            && (key.len()==16 || key.len()==48)
            && key.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b,b'-'|b'_'))
    })
}

impl Presence {
    fn activity(&self) -> Option<Value> {
        // SET_ACTIVITY over Discord RPC does not support the Streaming type.
        // Use Watching for both sides of a screen share and distinguish them in details.
        const PLAYING: u8 = 0;
        const WATCHING: u8 = 3;
        let (kind, details) = match self.mode.as_str() {
            "screen" => (WATCHING, "🔴 Transmitindo a tela ao vivo"),
            "watch" => (WATCHING, "Assistindo a uma transmissão"),
            "camera" => (PLAYING, "Em videochamada"),
            "call" => (PLAYING, "Em chamada de voz"),
            _ => return None,
        };
        let mut buttons=Vec::new();
        if let Some(url)=self.invite.as_deref().filter(|v| valid_url(v,false)) {
            buttons.push(json!({"label":if self.mode=="screen" {"Assistir no Lume"} else {"Entrar na sala"},"url":url}));
        }
        buttons.push(json!({"label":"Baixar Lume","url":DOWNLOAD}));
        let mut activity=json!({"type":kind,
            "details":details,"buttons":buttons,
            "assets":{"large_image":"lume","large_text":"Lume"}});
        let now=SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs();
        if self.start>0 && self.start<=now {
            activity["timestamps"]=json!({"start":self.start});
        }
        if let Some(n @ 1..=128)=self.participants {
            activity["state"]=json!(if n==1 {"1 participante".to_string()} else {format!("{n} participantes")});
        }
        if self.mode=="screen" && let Some(url)=self.preview.as_deref().filter(|v| valid_url(v,true)) {
            activity["assets"]=json!({"large_image":url,"large_text":"Prévia da transmissão"});
        }
        Some(activity)
    }
}

#[cfg(unix)]
async fn connect() -> io::Result<Stream> {
    let mut roots: Vec<_>=["XDG_RUNTIME_DIR","TMPDIR","TMP","TEMP"].iter()
        .filter_map(std::env::var_os).map(std::path::PathBuf::from).filter(|p|p.is_absolute()).collect();
    roots.push("/tmp".into());
    #[cfg(target_os="linux")]
    if let Some(path)=std::env::var_os("XDG_RUNTIME_DIR") {
        roots.push(std::path::PathBuf::from(path).join("app/com.discordapp.Discord"));
    }
    for dir in roots {
        for n in 0..10 {
            if let Ok(socket)=tokio::net::UnixStream::connect(dir.join(format!("discord-ipc-{n}"))).await {
                return Ok(Box::new(socket));
            }
        }
    }
    Err(io::ErrorKind::NotConnected.into())
}
#[cfg(windows)]
async fn connect() -> io::Result<Stream> {
    for n in 0..10 {
        if let Ok(pipe)=tokio::net::windows::named_pipe::ClientOptions::new()
            .open(format!(r"\\.\pipe\discord-ipc-{n}")) {
            return Ok(Box::new(pipe));
        }
    }
    Err(io::ErrorKind::NotConnected.into())
}

async fn write(pipe: &mut Stream, op:u32, payload:&[u8])->io::Result<()> {
    let mut frame=Vec::with_capacity(8+payload.len());
    frame.extend_from_slice(&op.to_le_bytes());
    frame.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    frame.extend_from_slice(payload);
    pipe.write_all(&frame).await
}
async fn exchange(pipe: &mut Stream, op:u32, request:Value)->io::Result<()> {
    write(pipe,op,request.to_string().as_bytes()).await?;
    for _ in 0..12 {
        let code=pipe.read_u32_le().await?;
        let len=pipe.read_u32_le().await?;
        if len>65536 {return Err(io::ErrorKind::InvalidData.into())}
        let mut payload=vec![0;len as usize];
        pipe.read_exact(&mut payload).await?;
        if code==3 {write(pipe,4,&payload).await?;continue}
        if code!=1 {return Err(io::ErrorKind::ConnectionAborted.into())}
        let response: Value=serde_json::from_slice(&payload)?;
        if response["evt"]=="ERROR" {return Err(io::ErrorKind::PermissionDenied.into())}
        if (op==0 && response["evt"]=="READY") ||
            (op==1 && response["nonce"]==request["nonce"] && response["cmd"]=="SET_ACTIVITY") {
            return Ok(());
        }
    }
    Err(io::ErrorKind::InvalidData.into())
}
async fn set(pipe:&mut Stream, activity:Value)->io::Result<()> {
    exchange(pipe,1,json!({"cmd":"SET_ACTIVITY","nonce":crate::room::secret(),
        "args":{"pid":std::process::id(),"activity":activity}})).await
}
async fn update(pipe:&mut Option<Stream>, presence:&Presence)->io::Result<()> {
    if pipe.is_none(){
        let mut p=connect().await?;
        exchange(&mut p,0,json!({"v":1,"client_id":presence.client_id})).await?;
        *pipe=Some(p);
    }
    set(pipe.as_mut().unwrap(),presence.activity().ok_or(io::ErrorKind::InvalidData)?).await
}

// Keep Discord delays out of the bridge's audio loop. The latest state wins.
pub(crate) struct Publisher {
    tx: watch::Sender<Option<Presence>>,
    status: watch::Receiver<&'static str>,
}
impl Publisher {
    pub fn new() -> Self {
        let (tx,rx)=watch::channel(None);
        let (report,status)=watch::channel("off");
        tokio::spawn(run(rx,report));
        Self{tx,status}
    }
    pub fn status(&self) -> Value { json!(*self.status.borrow()) }
    pub fn submit(&self,args:Value)->Result<Value,String>{
        let request:Option<Presence>=serde_json::from_value(args).map_err(|_|"Atividade inválida.")?;
        if request.as_ref().is_some_and(|p|!valid_id(&p.client_id)||p.activity().is_none()){
            return Err("Informe o Application ID público do Lume.".into());
        }
        self.tx.send_replace(request);
        Ok(Value::Null)
    }
}
async fn run(mut rx:watch::Receiver<Option<Presence>>,report:watch::Sender<&'static str>){
    let mut stream=None;
    let mut last=String::new();
    let mut next=Instant::now();
    loop {
        let delay=if stream.is_some(){60}else{25};
        let closed=tokio::select!{
            result=rx.changed()=>result.is_err(),
            _=sleep(Duration::from_secs(delay)),if !last.is_empty()=>false,
        };
        let request=rx.borrow_and_update().clone();
        if closed || request.as_ref().is_none_or(|p|p.client_id!=last) {
            if let Some(mut pipe)=stream.take(){
                let _=timeout(Duration::from_millis(750),set(&mut pipe,Value::Null)).await;
            }
            report.send_replace("off");
            last.clear();
            if closed {break}
        }
        let Some(presence)=request else {continue};
        if next>Instant::now(){
            tokio::select!{
                _=tokio::time::sleep_until(next)=>{},
                _=rx.changed()=>{rx.mark_changed();continue}
            }
        }
        last.clone_from(&presence.client_id);
        report.send_replace("connecting");
        let status=match timeout(Duration::from_secs(3),update(&mut stream,&presence)).await{
            Ok(Ok(()))=>"active",
            Ok(Err(e)) if e.kind()==io::ErrorKind::PermissionDenied=>"rejected",
            _=>"unavailable",
        };
        if status!="active" {stream=None}
        report.send_replace(status);
        next=Instant::now()+Duration::from_secs(5);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn screen_presence_uses_watching_and_preserves_actions() {
        let invite = "https://host.trycloudflare.com/#i=0123456789ABCDEF";
        let preview = format!("https://host.trycloudflare.com/preview/{}.jpg", "a".repeat(48));
        let mut p = Presence {
            client_id: default_id(),
            mode: "screen".into(),
            participants: Some(2),
            start: 1,
            invite: Some(invite.into()),
            preview: Some(preview.clone()),
        };
        let live = p.activity().unwrap();
        assert_eq!(live["type"], 3);
        assert_eq!(live["details"], "🔴 Transmitindo a tela ao vivo");
        assert_eq!(live["state"], "2 participantes");
        assert_eq!(live["timestamps"]["start"], 1);
        assert_eq!(live["assets"]["large_image"], preview);
        assert_eq!(live["buttons"], json!([
            {"label":"Assistir no Lume","url":invite},
            {"label":"Baixar Lume","url":DOWNLOAD}
        ]));
        for (mode, kind) in [("watch", 3), ("call", 0), ("camera", 0)] {
            p.mode = mode.into();
            let other = p.activity().unwrap();
            assert_eq!(other["type"], kind);
            assert_ne!(other["details"], live["details"]);
            assert_eq!(other["assets"]["large_image"], "lume");
        }
    }

    #[test]
    fn restrict_public_links(){
        assert!(valid_url("https://host.trycloudflare.com/#i=0123456789ABCDEF",false));
        assert!(!valid_url("https://host.trycloudflare.com/#h=0123456789ABCDEF",false));
        assert!(!valid_url("https://secret@host.trycloudflare.com/#i=0123456789ABCDEF",false));
        assert!(!valid_url("http://127.0.0.1:8080/#i=0123456789ABCDEF",false));
        assert!(!valid_id("x"));
    }
    #[tokio::test]
    async fn rpc_ready_ping_activity_and_clear(){
        let (a,b)=tokio::io::duplex(8192);
        let mut peer:Stream=Box::new(b);
        let mut pipe:Stream=Box::new(a);
        let task=tokio::spawn(async move {
            for op in [0,1,1] {
                assert_eq!(peer.read_u32_le().await.unwrap(),op);
                let n=peer.read_u32_le().await.unwrap();
                let mut data=vec![0;n as usize];
                peer.read_exact(&mut data).await.unwrap();
                let body:Value=serde_json::from_slice(&data).unwrap();
                if op==0 {
                    write(&mut peer,3,b"{}").await.unwrap();
                    assert_eq!(peer.read_u32_le().await.unwrap(),4);
                    assert_eq!(peer.read_u32_le().await.unwrap(),2);
                    peer.read_exact(&mut [0;2]).await.unwrap();
                    write(&mut peer,1,br#"{"evt":"READY"}"#).await.unwrap();
                } else {
                    assert_eq!(body["cmd"],"SET_ACTIVITY");
                    let reply=json!({"cmd":"SET_ACTIVITY","nonce":body["nonce"]});
                    write(&mut peer,1,reply.to_string().as_bytes()).await.unwrap();
                }
            }
        });
        exchange(&mut pipe,0,json!({"v":1})).await.unwrap();
        set(&mut pipe,json!({"details":"Lume"})).await.unwrap();
        set(&mut pipe,Value::Null).await.unwrap();
        task.await.unwrap();
    }
}
