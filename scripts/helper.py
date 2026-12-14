"""Downloads the official cloudflared helper for a desktop build and checks it
against the SHA-256 compiled into src/tunnel.rs. Writes the file and a small
Tauri config that adds it to the bundle.

    python3 scripts/helper.py x86_64-unknown-linux-gnu
    npx --prefix desktop tauri build --config desktop/tauri.helper.json
"""
import hashlib, io, json, re, sys, tarfile, urllib.request
from pathlib import Path

VERSION = "2026.12.0"
ROOT = Path(__file__).resolve().parent.parent
ASSETS = {
    "x86_64-pc-windows-msvc": ("cloudflared-windows-amd64.exe", "windows"),
    "x86_64-unknown-linux-gnu": ("cloudflared-linux-amd64", "linux"),
    "aarch64-apple-darwin": ("cloudflared-darwin-arm64.tgz", "mac-arm"),
    "x86_64-apple-darwin": ("cloudflared-darwin-amd64.tgz", "mac-intel"),
}

def expected(kind):
    src = (ROOT / "src/tunnel.rs").read_text()
    cfg = {
        "windows": r"#\[cfg\(windows\)\]",
        "mac-arm": r'#\[cfg\(all\(target_os = "macos", target_arch = "aarch64"\)\)\]',
        "mac-intel": r'#\[cfg\(all\(target_os = "macos", target_arch = "x86_64"\)\)\]',
        "linux": r'#\[cfg\(not\(any\(windows, target_os = "macos"\)\)\)\]',
    }[kind]
    return re.search(cfg + r'\s*const EXPECTED: &str = "([0-9a-f]{64})";', src).group(1)

def main(triple):
    asset, kind = ASSETS[triple]
    url = f"https://github.com/cloudflare/cloudflared/releases/download/{VERSION}/{asset}"
    req = urllib.request.Request(url, headers={"User-Agent": "lume-build"})
    data = urllib.request.urlopen(req, timeout=180).read()
    if asset.endswith(".tgz"):
        with tarfile.open(fileobj=io.BytesIO(data)) as tar:
            member = next(m for m in tar.getmembers() if m.isfile() and Path(m.name).name == "cloudflared")
            data = tar.extractfile(member).read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != expected(kind):
        sys.exit(f"SHA-256 diferente do esperado em src/tunnel.rs: {digest}")
    out = ROOT / "desktop/binaries"
    out.mkdir(exist_ok=True)
    ext = ".exe" if kind == "windows" else ""
    name = f"lume-tunnel-{triple}{ext}"
    (out / name).write_bytes(data)
    (out / name).chmod(0o755)
    if kind.startswith("mac"):
        # A resource keeps Cloudflare's signature. A sidecar would be re-signed
        # with the app and no longer match the pinned hash.
        bundle = {"resources": {f"binaries/{name}": "lume-tunnel", "../Assets.car": "Assets.car"}}
    else:
        bundle = {"externalBin": ["binaries/lume-tunnel"]}
    (ROOT / "desktop/tauri.helper.json").write_text(json.dumps({"bundle": bundle}, indent=2) + "\n")
    print(f"{name} conferido: {digest}")

if __name__ == "__main__":
    main(sys.argv[1])
