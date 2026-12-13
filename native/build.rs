use std::{env, path::PathBuf, process::Command};
fn main() {
    let output = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("media.wasm");
    println!("cargo:rerun-if-changed=dsp/lib.rs");
    let status = Command::new(env::var_os("RUSTC").unwrap())
        .args([
            "--edition=2024",
            "--target",
            "wasm32-unknown-unknown",
            "--crate-type=cdylib",
            "-Copt-level=3",
            "-Cpanic=abort",
            "-Cstrip=symbols",
            "dsp/lib.rs",
            "-o",
        ])
        .arg(output)
        .status()
        .expect("rustc");
    assert!(
        status.success(),
        "Instale rustup target add wasm32-unknown-unknown"
    );
    tauri_build::build()
}
