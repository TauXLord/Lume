"""Build a portable distribution without bundling the system WebView."""
from pathlib import Path
import hashlib, os, tomllib, platform, re, shutil, sys, urllib.request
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
hashes = re.findall('"([0-9a-f]{64})"', Path('src/tunnel.rs').read_text(encoding='utf-8'))
if hashlib.sha256(tunnel.read_bytes()).hexdigest()!=hashes[0 if windows else 3]:
    raise SystemExit('Hash do túnel incorreto')
tunnel.chmod(0o755)
program = out / ('Lume-Native'+ext)
shutil.copy2(root/('lume-native'+ext), program)
archive = out.parent/f'Lume-Native-beta5-{target}-x64.zip'
with ZipFile(archive,'w',compression=ZIP_DEFLATED,compresslevel=9) as z:
    for p in (program,tunnel,Path('native/LEIA-ME.txt')):
        z.write(p,p.name)
    if not windows:
        launcher = out/'Lume-Navegador'
        launcher.write_text('#!/bin/sh\nexec "$(dirname "$0")/Lume-Native" --browser\n', encoding='utf-8')
        launcher.chmod(0o755)
        z.write(launcher, launcher.name)
    for p in Path('licenses').glob('*'):
        if p.is_file():
            z.write(p,p.as_posix())
    # Include notices from the locked crates actually available to this build.
    registry = Path(os.environ.get('CARGO_HOME', Path.home()/'.cargo'))/'registry/src'
    notices = []
    for pkg in tomllib.loads(Path('native/Cargo.lock').read_text(encoding='utf-8'))['package']:
        name = pkg['name']+'-'+pkg['version']
        for folder in registry.glob('*/'+name):
            for file in sorted(folder.iterdir()):
                if file.is_file() and file.name.lower().startswith(('license','licence','copyright','notice','copying')):
                    notices.append(f'\n----- {name} • {file.name} -----\n'+file.read_text(encoding='utf-8',errors='replace'))
    if not any('----- tauri-' in n for n in notices):
        raise SystemExit('Faltam avisos do Tauri')
    z.writestr('licenses/Native.txt', ''.join(notices))
print('Binário',program.stat().st_size,'ZIP',archive.stat().st_size,hashlib.sha256(archive.read_bytes()).hexdigest())
