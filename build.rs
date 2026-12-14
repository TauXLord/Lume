// Compiles dsp/lib.rs to WebAssembly. The core serves it as /media.wasm, so
// voice detection and bitrate decisions run as Rust inside the page.
use std::{env, path::PathBuf, process::Command};

fn main() {
    apple();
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


fn apple() {
    println!("cargo:rustc-check-cfg=cfg(lume_macos_audio)");
    println!("cargo:rerun-if-changed=src/macos_audio.m");
    println!("cargo:rerun-if-env-changed=CC");
    println!("cargo:rerun-if-env-changed=AR");
    println!("cargo:rerun-if-env-changed=SDKROOT");

    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }

    let has_sdk =
        cfg!(target_os = "macos") || env::var_os("SDKROOT").is_some_and(|v| !v.is_empty());
    if !has_sdk {
        println!(
            "cargo:warning=Compilação cruzada macOS sem SDK Apple (SDKROOT ausente): áudio por processo desativado nesta build."
        );
        return;
    }

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR missing"));
    let obj = out_dir.join("macos_audio.o");
    let lib = out_dir.join("liblume_macos_audio.a");

    let arch = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        Ok("x86_64") => "x86_64",
        other => panic!("Unsupported macOS architecture: {other:?}"),
    };

    let cc = env::var("CC").unwrap_or_else(|_| "clang".into());
    let ar = env::var("AR").unwrap_or_else(|_| "ar".into());

    let status = Command::new(&cc)
        .args([
            "-c",
            "-fobjc-arc",
            "-O2",
            "-Wall",
            "-Wextra",
            "-arch",
            arch,
            "-mmacosx-version-min=15.0",
            "src/macos_audio.m",
            "-o",
        ])
        .arg(&obj)
        .status()
        .unwrap_or_else(|e| panic!("Failed to invoke {cc}: {e}"));
    assert!(status.success(), "{cc} failed compiling src/macos_audio.m");

    let status = Command::new(&ar)
        .arg("rcs")
        .arg(&lib)
        .arg(&obj)
        .status()
        .unwrap_or_else(|e| panic!("Failed to invoke {ar}: {e}"));
    assert!(
        status.success(),
        "{ar} failed archiving liblume_macos_audio.a"
    );

    println!("cargo:rustc-cfg=lume_macos_audio");
    println!("cargo:rustc-link-search=native={}", out_dir.display());
    println!("cargo:rustc-link-lib=static=lume_macos_audio");
    println!("cargo:rustc-link-lib=dylib=objc");
    println!("cargo:rustc-link-lib=framework=CoreAudio");
    println!("cargo:rustc-link-lib=framework=AudioToolbox");
    println!("cargo:rustc-link-lib=framework=CoreFoundation");
    println!("cargo:rustc-link-lib=framework=Foundation");
    println!("cargo:rustc-link-lib=framework=AppKit");
}
