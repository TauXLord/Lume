use axum::{Router, serve::Listener};
use sha2::{Digest, Sha256};
use std::{
    io,
    net::{Ipv4Addr, SocketAddr},
    sync::Arc,
    time::Duration,
};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{Semaphore, mpsc},
    time::timeout,
};
use tokio_rustls::{
    TlsAcceptor,
    rustls::{ServerConfig, pki_types::PrivatePkcs8KeyDer},
    server::TlsStream,
};
struct Accepted {
    addr: SocketAddr,
    rx: mpsc::Receiver<(TlsStream<TcpStream>, SocketAddr)>,
}
impl Listener for Accepted {
    type Io = TlsStream<TcpStream>;
    type Addr = SocketAddr;
    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        match self.rx.recv().await {
            Some(v) => v,
            None => std::future::pending().await,
        }
    }
    fn local_addr(&self) -> io::Result<SocketAddr> {
        Ok(self.addr)
    }
}
pub async fn start(ip: Ipv4Addr, app: Router) -> io::Result<(String, String)> {
    if !(ip.is_private() || cfg!(debug_assertions) && ip.is_loopback()) {
        return Err(io::Error::other("Selecione um IPv4 privado"));
    }
    let listener = TcpListener::bind((ip, 0)).await?;
    let addr = listener.local_addr()?;
    let key = rcgen::generate_simple_self_signed(vec![ip.to_string()]).map_err(io::Error::other)?;
    let cert = key.cert.der().clone();
    let pin = format!("{:x}", Sha256::digest(&cert));
    let cfg = ServerConfig::builder_with_provider(Arc::new(
        tokio_rustls::rustls::crypto::ring::default_provider(),
    ))
    .with_protocol_versions(&[&tokio_rustls::rustls::version::TLS13])
    .map_err(io::Error::other)?
    .with_no_client_auth()
    .with_single_cert(
        vec![cert],
        PrivatePkcs8KeyDer::from(key.signing_key.serialize_der()).into(),
    )
    .map_err(io::Error::other)?;
    let accept = TlsAcceptor::from(Arc::new(cfg));
    let (tx, rx) = mpsc::channel(32);
    tokio::spawn(async move {
        let _ = axum::serve(Accepted { addr, rx }, app).await;
    });
    tokio::spawn(async move {
        let cap = Arc::new(Semaphore::new(24));
        while let Ok((stream, peer)) = listener.accept().await {
            let Ok(permit) = cap.clone().try_acquire_owned() else {
                continue;
            };
            let a = accept.clone();
            let send = tx.clone();
            tokio::spawn(async move {
                let _permit = permit;
                if let Ok(Ok(tls)) = timeout(Duration::from_secs(5), a.accept(stream)).await {
                    let _ = send.try_send((tls, peer));
                }
            });
        }
    });
    Ok((format!("https://{addr}"), pin))
}
