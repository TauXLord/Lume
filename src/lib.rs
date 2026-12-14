//! Lume core: room server, LAN and tunnel transport, and the native bridge
//! that the desktop app and the browser page use for device features.
mod accounts;
mod boost;
mod capture;
mod discord;
mod lan;
mod native;
mod policy;
mod relay;
mod room;
mod server;
#[cfg(windows)]
mod system_audio;
mod tunnel;

// The WebAssembly module's own tests run on the host.
#[cfg(test)]
#[path = "../dsp/lib.rs"]
mod dsp;

pub use accounts::{backup, serve as directory_server};
pub use native::default_data_dir;

/// Uses the app folder for accounts, unless LUME_DATA names another one.
pub fn use_data_dir(dir: Option<&std::path::Path>) {
    accounts::init(dir)
}
pub use server::{Core, Options, Shell, ShellReply, capacity_from_env, open_browser, start};

pub const BANNER: &str =
    "Lume 2.0 beta 11 • Compartilhamento de tela\nMantenha o Lume aberto. Convide pelo botão dentro da sala.";
