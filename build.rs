// Compiles dsp/lib.rs to WebAssembly. The core serves it as /media.wasm, so
// voice detection and bitrate decisions run as Rust inside the page.
use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=dsp/lib.rs");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("media.wasm");
    let rustc = env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    let status = Command::new(rustc)
        .args([
            "--edition=2024",
            "--target=wasm32-unknown-unknown",
            "--crate-type=cdylib",
            "-Copt-level=3",
            "-Cpanic=abort",
            "-Cstrip=symbols",
            "dsp/lib.rs",
            "-o",
        ])
        .arg(&out)
        // Flags meant for the host target do not apply to WebAssembly.
        .env_remove("CARGO_ENCODED_RUSTFLAGS")
        .env_remove("RUSTFLAGS")
        .status()
        .expect("rustc");
    assert!(
        status.success(),
        "Instale o alvo WebAssembly: rustup target add wasm32-unknown-unknown"
    );
}
