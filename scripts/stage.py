"""Package one desktop app. Use a clean Electron distribution, preserving symlinks."""
import argparse, shutil, plistlib, subprocess, hashlib, re, sys, tempfile
from pathlib import Path
src=Path(__file__).resolve().parents[1]
def find_actool():
    if sys.platform!='darwin':return None
    found=shutil.which('actool')
    if found:return found
    try:
        out=subprocess.check_output(['xcrun','--find','actool'],stderr=subprocess.DEVNULL,text=True).strip()
        if out and Path(out).is_file():return out
    except Exception:pass
    xcode=Path('/Applications/Xcode.app/Contents/Developer/usr/bin/actool')
    return str(xcode) if xcode.is_file() else None
def stage_mac_icons(res):
    (res/'electron.icns').unlink(missing_ok=True)
    bundle=src/'Lume.icon'
    actool=find_actool() if bundle.is_dir() else None
    compiled=False
    if bundle.is_dir() and actool:
        with tempfile.TemporaryDirectory() as tmp:
            try:
                subprocess.check_call([
                    actool,str(bundle),'--compile',str(res),
                    '--output-format','human-readable-text',
                    '--output-partial-info-plist',str(Path(tmp)/'partial.plist'),
                    '--app-icon','Lume','--include-all-app-icons',
                    '--enable-on-demand-resources','NO','--development-region','en',
                    '--target-device','mac','--minimum-deployment-target','15.0',
                    '--platform','macosx'
                ])
                compiled=(res/'Assets.car').is_file() and (res/'Lume.icns').is_file()
            except subprocess.CalledProcessError:
                print('Aviso: actool falhou; usando Assets.car e Lume.icns pré-compilados.',file=sys.stderr)
    if not compiled:
        shutil.copy2(src/'Lume.icns',res/'Lume.icns')
        if (src/'Assets.car').is_file():shutil.copy2(src/'Assets.car',res/'Assets.car')
parser=argparse.ArgumentParser()
parser.add_argument('target',choices=['linux','win32-x64','darwin-arm64','darwin-x64'])
parser.add_argument('electron',type=Path)
parser.add_argument('rust',type=Path)
parser.add_argument('tunnel',type=Path)
parser.add_argument('dest',type=Path)
args=parser.parse_args()
mac=args.target.startswith('darwin')
win=args.target=='win32-x64'
suffix='.exe' if win else ''
dest=args.dest.resolve()
assert (args.electron/'version').read_text().strip()=='45.7.0'
if dest.exists():raise SystemExit('Use um diretório de saída novo')
hashes=re.findall('"([0-9a-f]{64})"',(src/'src/tunnel.rs').read_text())
expected=hashes[['win32-x64','darwin-arm64','darwin-x64','linux'].index(args.target)]
if hashlib.sha256(args.tunnel.read_bytes()).hexdigest()!=expected:raise SystemExit('cloudflared incorreto')
if mac:
    app=dest/'Lume.app'
    shutil.copytree(args.electron/'Electron.app',app,symlinks=True)
    bundle=app/'Contents'
    res=bundle/'Resources'
    (bundle/'MacOS/Electron').rename(bundle/'MacOS/Lume')
    stage_mac_icons(res)
else:
    shutil.copytree(args.electron,dest,symlinks=True)
    app=dest/('Lume.exe' if win else 'lume-desktop')
    (dest/('electron'+suffix)).rename(app)
    res=dest/'resources'
(res/'default_app.asar').unlink(missing_ok=True)
(res/'app').mkdir()
(res/'bin').mkdir()
for f in ['package.json','main.cjs','preload.cjs','streams.cjs','icon.png']:
    shutil.copy2(src/'desktop'/f,res/'app'/f)
for binary,name in [(args.rust,'lume'),(args.tunnel,'cloudflared')]:
    p=res/'bin'/(name+suffix)
    shutil.copy2(binary,p)
    p.chmod(0o755)
shutil.copytree(src/'licenses',res/'licenses')
for filename in ['LICENSE','LICENSES.chromium.html']:
    if mac:shutil.copy2(args.electron/filename,res/'licenses'/filename)
shutil.copy2(src/'LEIA-ME.txt',res)
result=subprocess.check_output(['node',str(src/'scripts/harden.mjs'),str(app),str(res)],text=True)
digest=result.strip().splitlines()[-1]
assert re.fullmatch('[0-9a-f]{64}',digest)
shutil.rmtree(res/'app')
if mac:
    info=bundle/'Info.plist'
    d=plistlib.loads(info.read_bytes())
    d.update(CFBundleName='Lume',CFBundleDisplayName='Lume',CFBundleExecutable='Lume',
         CFBundleIdentifier='app.lume.desktop',CFBundleIconFile='Lume.icns',
         **({'CFBundleIconName':'Lume'} if (res/'Assets.car').is_file() else {}),
         CFBundleShortVersionString='2.0.0',CFBundleVersion='2.0.0.2',
         LSApplicationCategoryType='public.app-category.social-networking',LSMinimumSystemVersion='15.0',
         NSMicrophoneUsageDescription='O Lume usa a entrada de áudio que você escolheu para conversar ou transmitir som.',
         NSAudioCaptureUsageDescription='O Lume usa o áudio do sistema quando você escolhe compartilhar com som.',
         NSScreenCaptureUsageDescription='Escolha uma janela ou tela para transmitir na sala.',
         NSLocalNetworkUsageDescription='O Lume conecta amigos pela rede local e estabelece chamadas diretas.',
         NSAppTransportSecurity={'NSAllowsLocalNetworking':True},
         ElectronAsarIntegrity={'Resources/app.asar':{'algorithm':'SHA256','hash':digest}})
    for k in ['NSCameraUsageDescription','NSBluetoothAlwaysUsageDescription']:d.pop(k,None)
    if not (res/'Assets.car').is_file():d.pop('CFBundleIconName',None)
    info.write_bytes(plistlib.dumps(d))
    for helper in (bundle/'Frameworks').glob('Electron Helper*.app'):
        old=helper.stem
        new=old.replace('Electron','Lume',1)
        contents=helper/'Contents'
        meta=contents/'Info.plist'
        props=plistlib.loads(meta.read_bytes())
        props.update(CFBundleName=new,CFBundleDisplayName=new,CFBundleExecutable=new,
                     CFBundleIdentifier='app.lume.desktop.helper'+''.join(c.lower() for c in new[11:] if c.isalpha()))
        meta.write_bytes(plistlib.dumps(props))
        (contents/'MacOS'/old).rename(contents/'MacOS'/new)
        helper.rename(helper.with_name(new+'.app'))

print(args.target,'ASAR',digest)
