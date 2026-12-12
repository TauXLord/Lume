"""Generate an NSIS installer and remove only the individual files we install."""
import subprocess,sys,tempfile
from pathlib import Path
directory=Path(sys.argv[1]).resolve()
out=Path(sys.argv[2]).resolve()
icon=Path(__file__).resolve().parents[1]/'lume.ico'
files=sorted(directory.rglob('*'),key=lambda f:-len(f.parts))
assert (directory/'resources/app.asar').is_file()
assert (directory/'Lume.exe').is_file()
registry=r'Software\Microsoft\Windows\CurrentVersion\Uninstall\LumeDesktop'
def remove(f):
    p=str(f.relative_to(directory)).replace('/','\\')
    cmd='RMDir' if f.is_dir() else 'Delete'
    return f'{cmd} "$INSTDIR\\{p}"'
removal='\n'.join(map(remove,files))
script=fr'''Unicode True
RequestExecutionLevel user
SetCompressor zlib
Name "Lume 2 Beta"
OutFile "{out}"
InstallDir "$LOCALAPPDATA\Programs\Lume"
Icon "{icon}"
UninstallIcon "{icon}"
!include MUI2.nsh
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"
Section "Lume"
SetShellVarContext current
SetOutPath "$INSTDIR"
File /r "{directory}/*"
WriteRegStr HKCU "Software\Classes\lume" "" "URL:Lume"
WriteRegStr HKCU "Software\Classes\lume" "URL Protocol" ""
WriteRegStr HKCU "Software\Classes\lume\shell\open\command" "" '"$INSTDIR\Lume.exe" "%1"'
WriteUninstaller "$INSTDIR\Desinstalar.exe"
CreateShortCut "$SMPROGRAMS\Lume.lnk" "$INSTDIR\Lume.exe"
CreateShortCut "$DESKTOP\Lume.lnk" "$INSTDIR\Lume.exe"
WriteRegStr HKCU "{registry}" "DisplayName" "Lume Desktop 2 Beta"
WriteRegStr HKCU "{registry}" "DisplayVersion" "2.0.0-beta.3"
WriteRegStr HKCU "{registry}" "DisplayIcon" "$INSTDIR\Lume.exe"
WriteRegStr HKCU "{registry}" "UninstallString" '"$INSTDIR\Desinstalar.exe"'
SectionEnd
Section "Uninstall"
SetShellVarContext current
Delete "$SMPROGRAMS\Lume.lnk"
Delete "$DESKTOP\Lume.lnk"
DeleteRegKey HKCU "{registry}"
DeleteRegKey HKCU "Software\Classes\lume"
{removal}
Delete "$INSTDIR\Desinstalar.exe"
RMDir "$INSTDIR"
SectionEnd
'''
with tempfile.TemporaryDirectory() as tmp:
    s=Path(tmp)/'lume.nsi'
    s.write_text(script,encoding='utf-8-sig')
    subprocess.run(['makensis','-V3',str(s)],check=True)
