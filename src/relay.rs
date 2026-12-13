// LAN guest connection. The page only talks to this core on the loopback.
// The core opens TLS 1.3 to the host and accepts exactly the certificate
// whose SHA-256 came in the invitation, then forwards the room messages.
use axum::extract::ws::{Message, WebSocket};
use futures_util::{SinkExt, StreamExt};
use sha2::{Digest, Sha256};
use std::{
    net::{Ipv4Addr, SocketAddrV4},
    sync::Arc,
    time::Duration,
};
use subtle::ConstantTimeEq;
use tokio::{net::TcpStream, sync::watch, time::timeout};
use tokio_rustls::{
    TlsConnector,
    rustls::{
        self, CertificateError, ClientConfig, DigitallySignedStruct, SignatureScheme,
        client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
        crypto::WebPkiSupportedAlgorithms,
        pki_types::{CertificateDer, ServerName, UnixTime},
    },
};
use tokio_tungstenite::tungstenite::{
    self, client::IntoClientRequest, http::HeaderValue, protocol::WebSocketConfig,
};

#[derive(Clone)]
pub struct Target {
    addr: SocketAddrV4,
    pin: [u8; 32],
}

fn private(ip: Ipv4Addr) -> bool {
    ip.is_private() || cfg!(debug_assertions) && ip.is_loopback()
}

/// Accepts only https://IPv4:port of a private network and a 64 hex pin.
pub fn parse(origin: &str, pin: &str) -> Option<Target> {
    let addr: SocketAddrV4 = origin.strip_prefix("https://")?.parse().ok()?;
    if !private(*addr.ip()) || addr.port() < 1024 || format!("https://{addr}") != origin {
        return None;
    }
    if pin.len() != 64 || !pin.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(&pin[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(Target { addr, pin: out })
}

#[derive(Debug)]
struct Pinned {
    pin: [u8; 32],
    algs: WebPkiSupportedAlgorithms,
}
impl ServerCertVerifier for Pinned {
    fn verify_server_cert(
        &self,
        end: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        if bool::from(Sha256::digest(end.as_ref()).as_slice().ct_eq(&self.pin)) {
            Ok(ServerCertVerified::assertion())
        } else {
            Err(rustls::Error::InvalidCertificate(
                CertificateError::ApplicationVerificationFailure,
            ))
        }
    }
    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Err(rustls::Error::General("TLS 1.3 obrigatório".into()))
    }
    // Proves that the host holds the private key of the pinned certificate.
    fn verify_tls13_signature(
        &self,
        msg: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(msg, cert, dss, &self.algs)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.algs.supported_schemes()
    }
}

type Remote = tokio_tungstenite::WebSocketStream<tokio_rustls::client::TlsStream<TcpStream>>;

pub async fn connect(t: &Target) -> Result<Remote, Box<dyn std::error::Error + Send + Sync>> {
    // ring keeps the build free of C toolchains beyond a compiler. TLS 1.3 with
    // a pinned certificate does not depend on the post-quantum key exchange.
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let verifier = Pinned {
        pin: t.pin,
        algs: provider.signature_verification_algorithms,
    };
    let cfg = ClientConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(verifier))
        .with_no_client_auth();
    let tcp = timeout(Duration::from_secs(8), TcpStream::connect(t.addr)).await??;
    tcp.set_nodelay(true)?;
    let name = ServerName::IpAddress((*t.addr.ip()).into());
    let tls = timeout(
        Duration::from_secs(8),
        TlsConnector::from(Arc::new(cfg)).connect(name, tcp),
    )
    .await??;
    let origin = format!("https://{}", t.addr);
    let mut req = format!("wss://{}/ws", t.addr).into_client_request()?;
    req.headers_mut()
        .insert("origin", HeaderValue::from_str(&origin)?);
    let cfg = WebSocketConfig::default()
        .max_message_size(Some(1 << 20))
        .max_frame_size(Some(1 << 20));
    let (ws, _) = timeout(
        Duration::from_secs(8),
        tokio_tungstenite::client_async_with_config(req, tls, Some(cfg)),
    )
    .await??;
    Ok(ws)
}

pub async fn bridge(mut client: WebSocket, t: Target, mut stop: watch::Receiver<u8>) {
    let Ok(remote) = connect(&t).await else {
        let msg = r#"{"t":"error","reason":"Não foi possível conectar ao anfitrião na rede local. Confira o código e o firewall."}"#;
        let _ = client.send(Message::Text(msg.into())).await;
        let _ = client.send(Message::Close(None)).await;
        return;
    };
    let (mut up, mut down) = remote.split();
    let wait = Duration::from_secs(5);
    loop {
        tokio::select! {
            m = client.recv() => match m {
                Some(Ok(Message::Text(text))) => {
                    let out = tungstenite::Message::Text(text.as_str().into());
                    if !matches!(timeout(wait, up.send(out)).await, Ok(Ok(()))) { break }
                }
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                _ => break,
            },
            m = down.next() => match m {
                Some(Ok(tungstenite::Message::Text(text))) => {
                    let out = Message::Text(text.as_str().into());
                    if !matches!(timeout(wait, client.send(out)).await, Ok(Ok(()))) { break }
                }
                Some(Ok(tungstenite::Message::Ping(_) | tungstenite::Message::Pong(_))) => {}
                _ => break,
            },
            _ = crate::server::closed(&mut stop) => break,
        }
    }
    let _ = timeout(Duration::from_millis(200), up.send(tungstenite::Message::Close(None))).await;
    let _ = timeout(Duration::from_millis(200), client.send(Message::Close(None))).await;
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn origins() {
        let pin = "ab".repeat(32);
        assert!(parse("https://192.168.0.4:40000", &pin).is_some());
        assert!(parse("https://10.1.2.3:1024", &pin).is_some());
        assert!(parse("https://8.8.8.8:40000", &pin).is_none());
        assert!(parse("http://192.168.0.4:40000", &pin).is_none());
        assert!(parse("https://192.168.0.4:80", &pin).is_none());
        assert!(parse("https://192.168.0.4:40000/x", &pin).is_none());
        assert!(parse("https://192.168.0.4:40000", "AB").is_none());
        assert!(parse("https://192.168.0.4:40000", &"AB".repeat(32)).is_none());
    }
}
