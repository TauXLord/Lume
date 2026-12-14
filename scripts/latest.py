"""Writes latest.json, the file the app's updater reads from a GitHub release.

Usage: python scripts/latest.py dist v2.0.0-beta.11

Each platform points at one package of the same release and carries the
minisign signature made in CI. The app checks that signature against the
public key in desktop/tauri.conf.json before installing.
"""
import datetime, json, pathlib, re, sys

REPO = "TauXLord/Lume"
# Updater platform key, then the package name pattern from the bundle job.
PACKAGES = {
    "windows-x86_64-nsis": r"^Lume-Windows-64bits-Instalar\.exe$",
    "darwin-aarch64-app": r"^Atualizacao-Mac-Apple-Silicon\.app\.tar\.gz$",
    "darwin-x86_64-app": r"^Atualizacao-Mac-Intel\.app\.tar\.gz$",
    "linux-x86_64-deb": r"^Lume-Linux-Ubuntu-Debian-64bits\.deb$",
}


def main(folder: str, tag: str) -> None:
    if not re.fullmatch(r"v\d+\.\d+\.\d+(-beta\.\d+)?", tag):
        raise SystemExit("Versão inválida: " + tag)
    dist = pathlib.Path(folder)
    platforms = {}
    for key, pattern in PACKAGES.items():
        found = [p for p in dist.iterdir() if re.search(pattern, p.name)]
        if len(found) != 1:
            raise SystemExit(f"{key}: esperado um pacote, encontrado {len(found)}")
        package = found[0]
        signature = package.with_name(package.name + ".sig").read_text().strip()
        platforms[key] = {
            "signature": signature,
            "url": f"https://github.com/{REPO}/releases/download/{tag}/{package.name}",
        }
        # Without the installer suffix, for updaters that look up os-arch.
        platforms.setdefault(key.rsplit("-", 1)[0], platforms[key])
    latest = {
        "version": tag[1:],
        "notes": f"Notas da versão e instruções de instalação em https://github.com/{REPO}/releases/tag/{tag}",
        "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": platforms,
    }
    (dist / "latest.json").write_text(json.dumps(latest, indent=2) + "\n")
    print("latest.json:", ", ".join(sorted(platforms)))


if __name__ == "__main__":
    main(*sys.argv[1:3])
