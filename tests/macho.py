"""SHA-256 code-page check for thin Mach-O ad-hoc binaries. Not Apple verification."""
import sys, struct, hashlib, plistlib
from pathlib import Path
def check(p):
    b=p.read_bytes()
    if b[:4]!=bytes.fromhex('cffaedfe'):return False
    entries=struct.unpack_from('<I',b,16)[0]
    i=32
    for j in range(entries):
        cmd,length=struct.unpack_from('<II',b,i)
        if cmd==29:break
        i+=length
    assert cmd==29,p
    offset,size=struct.unpack_from('<II',b,i+8)
    blob=b[offset:offset+size]
    magic,length,n=struct.unpack_from('>III',blob)
    assert magic==0xfade0cc0
    for j in range(n):
        slot,pos=struct.unpack_from('>II',blob,12+j*8)
        if slot==0:break
    cd=blob[pos:]
    assert struct.unpack_from('>I',cd)[0]==0xfade0c02
    h,ident,special,count,end=struct.unpack_from('>IIIII',cd,16)
    length,kind,platform,page=struct.unpack_from('BBBB',cd,36)
    assert length==32 and kind==2 and count>0 and end<=offset
    step=1<<page
    assert (end+step-1)//step==count
    for j in range(count):
        assert cd[h+j*32:h+(j+1)*32]==hashlib.sha256(b[j*step:min((j+1)*step,end)]).digest(),(p,j)
    if p.parent.name=='MacOS' and p.name=='Lume':
        for k,f in [(1,'Info.plist'),(3,'_CodeSignature/CodeResources')]:
            assert cd[h-k*32:h-(k-1)*32]==hashlib.sha256((p.parents[1]/f).read_bytes()).digest(),f
    return True
for arg in sys.argv[1:]:
    root=Path(arg)/'Contents'
    p=root/'Resources/app.asar'
    data=p.read_bytes()
    size=struct.unpack_from('<I',data,12)[0]
    assert hashlib.sha256(data[16:16+size]).hexdigest()==plistlib.loads((root/'Info.plist').read_bytes())['ElectronAsarIntegrity']['Resources/app.asar']['hash']
    binaries=[root/'MacOS/Lume',root/'Resources/bin/lume',root/'Frameworks/Electron Framework.framework/Electron Framework']
    binaries+=list(root.glob('Frameworks/Lume*.app/Contents/MacOS/Lume*'))
    assert len(binaries)==7
    assert all(check(p) for p in binaries)
    print('PASS',arg,len(binaries),'Mach-O page hashes, ASAR, Info.plist, CodeResources')
