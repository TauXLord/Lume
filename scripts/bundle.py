"""Build an unsigned QA artifact using the installed native Electron and a pinned tunnel."""
import hashlib
from pathlib import Path
import platform
import subprocess
import sys
import tarfile
import urllib.request

root = Path(__file__).resolve().parents[1]
if Path.cwd() != root:
    sys.exit("Execute na raiz do projeto")
target = {'linux': 'linux-x64', 'win32': 'win32-x64', 'darwin': 'darwin-arm64'
          if platform.machine() == 'arm64' else 'darwin-x64'}[sys.platform]
if target.endswith('x64') and platform.machine().lower() not in ('x86_64', 'amd64'):
    sys.exit('Arquitetura não empacotada')
mac = sys.platform == 'darwin'
win = sys.platform == 'win32'
out = root/'dist'
out.mkdir(exist_ok=True)
stage = root/'build'/target
stage.parent.mkdir(exist_ok=True)
helper = stage.parent/('cloudflared.exe' if win else 'cloudflared')
if not helper.exists():
    asset = {'win32-x64': 'windows-amd64.exe', 'linux-x64': 'linux-amd64',
             'darwin-x64': 'darwin-amd64.tgz', 'darwin-arm64': 'darwin-arm64.tgz'}[target]
    tmp = helper.with_suffix('.download')
    urllib.request.urlretrieve('https://github.com/cloudflare/cloudflared/releases/download/2026.12.0/cloudflared-'+asset, tmp)
    if mac:
        with tarfile.open(tmp, 'r:gz') as archive:
            item = next(f for f in archive if f.isfile() and Path(f.name).name == 'cloudflared')
            helper.write_bytes(archive.extractfile(item).read())
        tmp.unlink()
    else:
        tmp.rename(helper)
# stage.py checks the OS-specific SHA-256 against src/tunnel.rs before copying.
def run(*args):
    subprocess.run(args, check=True)
run(sys.executable, 'scripts/stage.py', 'linux' if sys.platform == 'linux' else target,
    'desktop/node_modules/electron/dist', 'target/release/lume'+('.exe' if win else ''), helper, stage)
artifact = out/('Lume-'+target+('.zip' if mac else '.exe' if win else '.deb'))
if mac:
    run('sh','scripts/macos.sh',stage/'Lume.app')
    run('ditto','-c','-k','--keepParent',stage/'Lume.app',artifact)
else:
    run(sys.executable,'scripts/windows.py' if win else 'scripts/linux.py',stage,artifact)
print(hashlib.sha256(artifact.read_bytes()).hexdigest(),artifact.name)
