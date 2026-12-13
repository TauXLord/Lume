use super::*;
use std::{
    fs,
    io::{Read, Write},
    net::TcpStream,
    time::Duration,
};

#[test]
fn authenticated_settings_and_electron_migration() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().to_owned();
    let legacy = dir.join("ajustes-v2.json");
    fs::write(&legacy, r#"{"calls":77}"#).unwrap();
    let (ready, start) = oneshot::channel();
    let (end, stop) = oneshot::channel();
    let worker = std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .worker_threads(2)
            .build()
            .unwrap();
        rt.block_on(lume::run_embedded(lume::Embedded {
            data_dir: dir.join("dados"),
            handlers: profile::handlers(dir),
            ready,
            stop,
        }))
        .unwrap()
    });
    let url = start.blocking_recv().unwrap();
    let (origin, key) = url.split_once("/#h=").unwrap();
    let host = origin.strip_prefix("http://").unwrap();
    let post = |authority: &str, site: &str, secret: &str, body: &str| {
        let mut sock = TcpStream::connect(host).unwrap();
        sock.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(sock,"POST /desktop/preferences HTTP/1.1\r\nHost: {authority}\r\nOrigin: {site}\r\nX-Lume: {secret}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
        let mut response = String::new();
        sock.read_to_string(&mut response).unwrap();
        response
    };
    for response in [
        post(host, origin, "", "{}"),
        post(host, "https://example.org", key, "{}"),
        post("example.org", origin, key, "{}"),
    ] {
        assert!(response.starts_with("HTTP/1.1 403"));
    }
    let initial = post(host, origin, key, "null");
    assert!(initial.contains("cache-control: no-store"));
    assert!(initial.ends_with(r#"{"calls":77}"#));
    assert!(post(host, origin, key, "[]").starts_with("HTTP/1.1 400"));
    assert!(post(host, origin, key, r#"{"calls":25}"#).ends_with("true"));
    assert!(post(host, origin, key, "null").ends_with(r#"{"calls":25}"#));
    assert_eq!(fs::read_to_string(legacy).unwrap(), r#"{"calls":77}"#);
    end.send(()).unwrap();
    worker.join().unwrap();
}
