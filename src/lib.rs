//! Lume core: room server, LAN and tunnel transport, and the native bridge
//! that the desktop app and the browser page use for device features.
mod capture;
mod lan;
mod native;
mod relay;
mod room;
mod server;
#[cfg(windows)]
mod system_audio;
mod tunnel;

pub use native::default_data_dir;
pub use server::{Core, Options, Shell, capacity_from_env, open_browser, start};

pub const BANNER: &str =
    "Lume 2.0 beta 3 • Compartilhamento de tela\nMantenha o Lume aberto. Convide pelo botão dentro da sala.";
