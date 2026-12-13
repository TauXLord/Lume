"""Exercise restart, admission, session revocation and backup against a private temp DB."""
import asyncio, json, os, sqlite3, sys, tempfile, urllib.request
from urllib.parse import urlsplit
from loopback import expect,send,login
import websockets

async def run(root):
    env={**os.environ,'LUME_DATA':root}
    async def start():
        p=await asyncio.create_subprocess_exec(sys.argv[1],'--no-open',stdout=asyncio.subprocess.PIPE,env=env)
        while line:=await p.stdout.readline():
            if b'#h=' in line:return p,urlsplit(line.decode().strip())
        raise RuntimeError('startup')
    def api(op,**data):
        req=urllib.request.Request('http://'+url.netloc+'/account',json.dumps(dict(op=op,**data)).encode(),{'Content-Type':'application/json','X-Lume':url.fragment[2:]})
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req,timeout=10) as res:
            return json.load(res)
    async def host(token):
        origin='http://'+url.netloc
        ws=await websockets.connect('ws://'+url.netloc+'/ws',origin=origin,proxy=None)
        await ws.send('identify')
        challenge=(await expect(ws,'challenge'))['challenge']
        sig=api('sign',token=token,challenge=challenge)
        await ws.send(json.dumps(dict(name='Host',key=url.fragment[2:],uid=sig['id'],proof=sig['proof'])))
        await expect(ws,'welcome')
        return ws,(await expect(ws,'invite'))['url']
    p,url=await start()
    try:
        a=api('register',user='reopen',password='test-only-password',device='desktop')
        t=a['token']
        api('save',token=t,profile={'name':'Host','calls':71})
        ws,invite=await host(t)
        await send(ws,'configure',name='Draco',image='',mode='restricted',limit=6)
        await expect(ws,'state',lambda m:m['mode']=='restricted')
        g=await login(invite,'Guest')
        assert 'restrito' in (await expect(g,'error'))['reason']
        await send(ws,'leave')
        await asyncio.wait_for(p.wait(),5)
        p,url=await start()
        b=api('me',token=t)['account']
        assert b['id']==a['account']['id'] and b['profile']['calls']==71
        ws,invite=await host(t)
        state=await expect(ws,'state')
        assert state['mode']=='restricted' and state['name']=='Draco' and state['limit']==6
        api('logout',token=t)
        assert api('me',token=t)['expired']
        assert api('login',user='reopen',password='test-only-password')['account']['id']==b['id']
        await send(ws,'leave')
        await asyncio.wait_for(p.wait(),5)
        backup=await asyncio.create_subprocess_exec(sys.argv[1],'--backup',stdout=asyncio.subprocess.PIPE,env=env)
        target=(await backup.communicate())[0].decode().strip()
        with sqlite3.connect(target) as db:
            row=db.execute('select hash,id from accounts').fetchone()
            assert row[0].startswith('$argon2id$') and row[1]==b['id']
        print('PASS directory, leave/reopen, restricted policy, logout, login and backup')
    finally:
        if p.returncode is None:p.kill();await p.wait()
if __name__=='__main__':
    with tempfile.TemporaryDirectory() as root:asyncio.run(run(root))
