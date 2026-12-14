"""Prepare downloadable assets from the current Tauri/Capacitor build only."""
import base64
import hashlib
import json
from pathlib import Path
import sys

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
import latest

ROOT = Path(__file__).resolve().parents[1]
CONF = json.loads((ROOT / 'desktop/tauri.conf.json').read_text())
VERSION = CONF['version']
FILES = {
    f'Lume_{VERSION}_x64-setup.exe': 'Lume-Windows-64bits-Instalar.exe',
    f'Lume_{VERSION}_amd64.deb': 'Lume-Linux-Ubuntu-Debian-64bits.deb',
    'app-debug.apk': 'Lume-Android-Teste.apk',
}
for arch, model in (('aarch64', 'Apple-Silicon'), ('x86_64', 'Intel')):
    suffix = 'aarch64' if arch == 'aarch64' else 'x64'
    FILES[f'Lume_{VERSION}_{suffix}.dmg'] = f'Lume-Mac-{model}.dmg'
    FILES[f'Lume-{arch}-apple-darwin.app.zip'] = f'Lume-Mac-{model}.zip'
    FILES[f'Lume-{arch}-apple-darwin.app.tar.gz'] = f'Atualizacao-Mac-{model}.app.tar.gz'


def verify(path, encoded):
    """Verify the payload and the trusted comment (Tauri minisign format)."""
    decode = base64.b64decode
    key = decode(decode(CONF['plugins']['updater']['pubkey']).splitlines()[1])
    _, raw, comment, seal = decode(encoded).splitlines()
    sig = decode(raw)
    prefix = b'trusted comment: '
    if (sig[:2] not in (b'Ed', b'ED') or sig[2:10] != key[2:10]
            or not comment.startswith(prefix)):
        raise ValueError('Assinatura inesperada')
    public = Ed25519PublicKey.from_public_bytes(key[10:])
    data = path.read_bytes()
    public.verify(sig[10:], hashlib.blake2b(data).digest() if sig[:2] == b'ED' else data)
    public.verify(decode(seal), sig[10:] + comment[len(prefix):])


def prepare(src, out):
    out.mkdir(exist_ok=False)
    for original, name in FILES.items():
        paths = list(src.rglob(original))
        if len(paths) != 1 or not paths[0].is_file() or not paths[0].stat().st_size:
            raise SystemExit(f'Pacote ausente, duplicado ou vazio: {original}')
        path = paths[0]
        if name.endswith(('.exe', '.deb', '.tar.gz')):
            sig = path.with_name(original + '.sig')
            verify(path, sig.read_text().strip())
            sig.rename(out / (name + '.sig'))
        path.rename(out / name)
    latest.main(str(out), 'v' + VERSION)
    hashes = []
    for path in sorted(out.iterdir()):
        with path.open('rb') as f:
            hashes.append(hashlib.file_digest(f, 'sha256').hexdigest() + '  ' + path.name)
    (out / 'SHA256SUMS.txt').write_text('\n'.join(hashes) + '\n')


if __name__ == '__main__':
    prepare(Path(sys.argv[1]), Path(sys.argv[2]))
