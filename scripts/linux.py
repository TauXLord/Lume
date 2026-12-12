"""Debian x64 packaging from a clean stage directory."""
from pathlib import Path
import sys,tempfile,subprocess,shutil
stage=Path(sys.argv[1]).resolve()
assert (stage/'resources/app.asar').exists()
src=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as tmp:
    root=Path(tmp)
    shutil.copytree(stage,root/'opt/lume')
    def save(p,txt):
        target=root/p
        target.parent.mkdir(exist_ok=True,parents=True)
        target.write_text(txt)
    save('DEBIAN/control','''Package: lume-desktop
Version: 2.0.0~beta3
Section: net
Priority: optional
Architecture: amd64
Maintainer: Lume Desktop <lume@localhost>
Depends: libc6 (>= 2.39), libgtk-3-0t64 | libgtk-3-0, libnss3, libgbm1, libasound2t64 | libasound2, libxss1, libx11-6, libxkbcommon0, libdrm2, libnotify4, libxtst6, libatk-bridge2.0-0t64 | libatk-bridge2.0-0, libxdamage1, libxrandr2, libxcomposite1, libxfixes3, libdbus-1-3, libnspr4
Recommends: pulseaudio-utils, xdg-desktop-portal
Description: Lume Desktop - voz e tela entre amigos
 Aplicativo de salas temporárias com áudio e vídeo por WebRTC.
''')
    save('usr/share/applications/lume.desktop','''[Desktop Entry]
Type=Application
Name=Lume
Comment=Voz e tela entre amigos
Exec=/opt/lume/lume-desktop %u
MimeType=x-scheme-handler/lume;
Icon=lume
Terminal=false
Categories=Network;Chat;AudioVideo;
StartupWMClass=Lume
''')
    icons=root/'usr/share/icons/hicolor/256x256/apps'
    icons.mkdir(parents=True)
    shutil.copy2(src/'desktop/icon.png',icons/'lume.png')
    for f in (root/'opt/lume').rglob('*'):
        f.chmod(0o755 if f.is_dir() or f.stat().st_mode & 0o111 else 0o644)
    root.chmod(0o755)
    subprocess.run(['dpkg-deb','--root-owner-group','-Zzstd','-z8','--build',root,Path(sys.argv[2]).resolve()],check=True)
