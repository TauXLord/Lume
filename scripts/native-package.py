"""Build a portable distribution without bundling the system WebView."""
from pathlib import Path
import hashlib, platform, re, shutil, sys, urllib.request
from zipfile import ZipFile, ZIP_DEFLATED

assert sys.platform in ('linux','win32') and platform.machine().lower() in ('amd64','x86_64')
windows = sys.platform == 'win32'
ext = '.exe' if windows else ''
target = 'windows' if windows else 'linux'
root = Path('native/target/release')
out = Path('dist/native')
out.mkdir(exist_ok=True, parents=True)
tunnel = out / ('cloudflared'+ext)
if not tunnel.exists():
    url = f'https://github.com/cloudflare/cloudflared/releases/download/2026.12.0/cloudflared-{target}-amd64{ext}'
    urllib.request.urlretrieve(url, tunnel)
hashes = re.findall('"([0-9a-f]{64})"', Path('src/tunnel.rs').read_text())
if hashlib.sha256(tunnel.read_bytes()).hexdigest()!=hashes[0 if windows else 3]:
    raise SystemExit('Hash do túnel incorreto')
tunnel.chmod(0o755)
program = out / ('Lume-Native'+ext)
shutil.copy2(root/('lume-native'+ext), program)
archive = out.parent/f'Lume-Native-beta5-{target}-x64.zip'
with ZipFile(archive,'w',compression=ZIP_DEFLATED,compresslevel=9) as z:
    for p in (program,tunnel,Path('native/LEIA-ME.txt')):
        z.write(p,p.name)
    for p in Path('licenses').glob('*'):
        if p.is_file() and 'cloudflared' in p.name.lower():
            z.write(p,p.as_posix())
print('Binário',program.stat().st_size,'ZIP',archive.stat().st_size,hashlib.sha256(archive.read_bytes()).hexdigest())
