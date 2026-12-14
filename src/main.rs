// Command line core. It opens the room in the default browser, or prints the
// private address with --no-open, and exits when the room ends. The desktop
// app embeds the same library.
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::time::sleep;

struct Browser(Mutex<String>);
impl lume::Shell for Browser {
    fn kind(&self) -> &'static str {
        "browser"
    }
    fn indicator(&self, title: &str) {
        let mut last = self.0.lock().unwrap();
        if *last != title {
            title.clone_into(&mut last);
            println!("{title}");
        }
    }
}

#[tokio::main(worker_threads = 2)]
async fn main() -> std::io::Result<()> {
    let data = lume::default_data_dir();
    lume::use_data_dir(data.as_deref());
    // Shared account server for several devices. Put it behind HTTPS.
    if std::env::args().any(|a| a == "--directory") {
        return lume::directory_server().await;
    }
    if std::env::args().any(|a| a == "--backup") {
        return lume::backup().map_err(std::io::Error::other);
    }
    let core = lume::start(lume::Options {
        capacity: lume::capacity_from_env(),
        shell: Some(Arc::new(Browser(Mutex::default()))),
        data_dir: data,
    })
    .await?;
    println!("{}", lume::BANNER);
    if std::env::args().any(|a| a == "--no-open") || !lume::open_browser(core.url()) {
        println!("Endereço local privado. Não envie a ninguém.\n{}", core.url())
    }
    tokio::select! {
        _ = core.finished() => {}
        _ = tokio::signal::ctrl_c() => {}
        _ = async {
            loop {
                sleep(Duration::from_secs(900)).await;
                if !core.active() {
                    break;
                }
            }
        } => {}
    }
    core.close();
    // Let sessions deliver their last messages and helpers stop.
    sleep(Duration::from_millis(250)).await;
    Ok(())
}
