"""Actual local WS + DTLS/SRTP peers, generated media only. No external services."""
import asyncio, time, hashlib, ssl, sys, json, re, statistics, os
from fractions import Fraction
from urllib.parse import urlsplit, parse_qs
import websockets, psutil, aioice.ice
from aiortc import (RTCPeerConnection, RTCConfiguration, RTCSessionDescription,
                   VideoStreamTrack, AudioStreamTrack)
from av import VideoFrame
aioice.ice.get_host_addresses=lambda **kw:['127.0.0.1'] if kw.get('use_ipv4') else []
now=time.monotonic
stress='--stress' in sys.argv
capacity=64 if stress else 24
streams=8 if stress else 4
duration_target=max(43,int(os.environ.get('LUME_TEST_SECONDS','180'))) if stress else 43
batch=capacity*2

class Pattern(VideoStreamTrack):
    def __init__(self,w,h,fps):
        super().__init__()
        self.w,self.h,self.fps,self.i=w,h,fps,0
        self.start=None
    async def recv(self):
        if self.start is None:self.start=now()
        await asyncio.sleep(max(0,self.start+self.i/self.fps-now()))
        frame=VideoFrame(self.w,self.h,'yuv420p')
        for i,p in enumerate(frame.planes):
            p.update(bytes([35+(self.i%8)*22 if i==0 else 128])*p.buffer_size)
        frame.pts,frame.time_base=self.i*90000//self.fps,Fraction(1,90000)
        self.i+=1
        return frame

async def login(url,name,**kw):
    u=urlsplit(url)
    fragment=parse_qs(u.fragment)
    args={}
    if u.scheme=='https':
        ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        ctx.check_hostname=False
        ctx.verify_mode=ssl.CERT_NONE
        args['ssl']=ctx
    s=await websockets.connect(('wss' if args else 'ws')+'://'+u.netloc+'/ws',
                                origin=u.scheme+'://'+u.netloc,proxy=None,max_queue=128,**args)
    if args:
        tls=s.transport.get_extra_info('ssl_object')
        assert tls.version()=='TLSv1.3'
        if hashlib.sha256(tls.getpeercert(binary_form=True)).hexdigest()!=fragment['p'][0]:
            await s.close()
            raise ValueError('PIN')
    await s.send(json.dumps(dict(name=name,key='' if 'resume' in kw else fragment.get('i',fragment.get('h'))[0],**kw)))
    return s

async def expect(s,t,check=lambda m:True):
    async with asyncio.timeout(7):
        while True:
            m=json.loads(await s.recv())
            if m['t']==t and check(m):return m
            if m['t'] in ('error','end'):raise RuntimeError(m['reason'])

async def send(s,t,**kw):
    await s.send(json.dumps(dict(t=t,**kw)))

async def sdp(sender,receiver,src,dst,to,description):
    await src.setLocalDescription(description)
    obj={'type':src.localDescription.type,'sdp':src.localDescription.sdp}
    await send(sender,'signal',to=to,data={'description':obj})
    message=await expect(receiver,'signal')
    await dst.setRemoteDescription(RTCSessionDescription(**message['data']['description']))

async def media(users,formats):
    pairs=[]
    try:
        for uid,fmt in enumerate(formats,1):
            host,user=users[0],users[uid]
            await send(user,'share',on=True)
            await expect(host,'state',lambda e:any(u['id']==uid and u['screen'] for u in e['users']))
            await send(host,'watch',to=uid,level=2 if uid==1 else 1)
            await expect(host,'view',lambda m:m['id']==uid and m['level']>0)
            await expect(user,'watch',lambda m:m['id']==0 and m['level']>0)
            a,b=[RTCPeerConnection(RTCConfiguration(iceServers=[])) for _ in range(2)]
            pairs.append((a,b))
            a.addTransceiver('video',direction='sendrecv')
            a.addTransceiver(AudioStreamTrack(),direction='sendrecv')
            a.addTransceiver('audio',direction='sendrecv')
            await sdp(host,user,a,b,uid,await a.createOffer())
            for tr,track in zip(b.getTransceivers(),[Pattern(*fmt),AudioStreamTrack(),AudioStreamTrack()]):
                tr.direction='sendrecv'
                tr.sender.replaceTrack(track)
            await sdp(user,host,b,a,0,await b.createAnswer())
        async def frames(pc,slot,fmt=None):
            track=pc.getTransceivers()[slot].receiver.track
            n=0
            tones=set()
            while now()<end:
                frame=await asyncio.wait_for(track.recv(),4)
                if now()<start:continue
                n+=1
                if fmt:
                    assert (frame.width,frame.height)==fmt[:2]
                    tones.add(bytes(memoryview(frame.planes[0])[:1])[0])
            assert n>15 and (not fmt or len(tones)>3)
            return n
        start=now()+1
        end=start+5
        totals=await asyncio.gather(*(task for (a,b),fmt in zip(pairs,formats) for task in
                        [frames(a,0,fmt),frames(a,1),frames(a,2),frames(b,1)]))
        assert all(p.connectionState=='connected' for pair in pairs for p in pair)
        for i,fmt in enumerate(formats):
            print('WebRTC 5s',fmt,'video/voice/sound/return',totals[i*4:i*4+4])
        for uid in range(1,len(pairs)+1):
            await send(users[0],'watch',to=uid,level=0)
            await expect(users[uid],'watch',lambda m:m['level']==0)
            await send(users[uid],'share',on=False)
            await expect(users[0],'state',lambda m:not any(u['id']==uid and u['screen'] for u in m['users']))
    finally:
        await asyncio.gather(*(pc.close() for pair in pairs for pc in pair))

async def test():
    proc=await asyncio.create_subprocess_exec(sys.argv[1],'--no-open',stdout=asyncio.subprocess.PIPE,env={**os.environ,'LUME_CAPACITY':str(capacity)})
    ps=psutil.Process(proc.pid)
    users=[];tokens=[]
    sample=None
    try:
        while True:
            line=await proc.stdout.readline()
            if not line:raise RuntimeError('Startup')
            if re.search(b'127.0.0.1:.*#h=',line):break
        base=line.decode().strip()
        lan='--lan' in sys.argv
        admin=await login(base,'Amigo0',**({'lan':'127.0.0.1'} if lan else {}))
        users.append(admin)
        tokens.append((await expect(admin,'welcome'))['resume'])
        url=(await expect(admin,'invite'))['url']
        if lan:
            try:await login(url[:-1]+('0' if url[-1]!='0' else '1'),'Alterado')
            except ValueError as e:assert str(e)=='PIN'
            else:raise AssertionError('pin')
        for i in range(1,2 if lan else capacity):
            if i%22==0:await asyncio.sleep(1.05)
            s=await login(url,'Amigo'+str(i))
            pin=(await expect(s,'pending'))['pin']
            row=(await expect(admin,'queue',lambda m:m['people']))['people'][0]
            assert pin==row['pin']
            await send(admin,'admit',id=row['id'])
            welcome=await expect(s,'welcome')
            assert welcome['id']==i
            users.append(s);tokens.append(welcome['resume'])
        if lan:
            print('PASS TLS 1.3, pin rejected/accepted, approval on loopback')
            await send(admin,'leave')
            await asyncio.wait_for(proc.wait(),5)
            return
        await expect(admin,'state',lambda m:len(m['users'])==capacity)
        extra=await login(url,'Extra')
        assert 'cheia' in (await expect(extra,'error'))['reason']
        start=now()
        mem=[]
        async def measure():
            while True:
                mem.append(ps.memory_info().rss/1048576)
                await asyncio.sleep(.10)
        sample=asyncio.create_task(measure())
        cpu=lambda:sum(ps.cpu_times()[:2])
        c0=cpu()
        print('PASS',capacity,'users / excess rejected')
        times=[]
        async def chats(start_ix,count):
            for i in range(start_ix,start_ix+count):
                t=now()
                await send(users[i%capacity],'chat',text=str(i))
                replies=await asyncio.gather(*(expect(u,'chat') for u in users))
                assert all(m['text']==str(i) for m in replies)
                times.append(1000*(now()-t))
                await asyncio.sleep(.04)
        await chats(0,batch)
        await send(admin,'rotate')
        fresh=(await expect(admin,'invite'))['url']
        bad=await login(url,'Antigo')
        assert 'válido' in (await expect(bad,'error'))['reason']
        for i in [0,1,5,8,12,23]:
            await users[i].close()
            old=tokens[i]
            target=base if i==0 else fresh
            users[i]=await login(target,'Amigo'+str(i),id=i,resume=old)
            welcome=await expect(users[i],'welcome')
            assert welcome['id']==i and welcome['resume']!=old
            tokens[i]=welcome['resume']
            bad=await login(target,'Amigo'+str(i),id=i,resume=old)
            assert 'revogada' in (await expect(bad,'error'))['reason']
        admin=users[0]
        print('PASS rotation, 6 reconnects including host, 6 token replays denied')
        await media(users,[(1280,720,30)]+[(640,360,15)]*(streams-1))
        await media(users,[(1920,1080,60)])
        if '--uhd' in sys.argv:
            await media(users,[(2560,1440,15)])
            await media(users,[(3840,2160,15)])
        await asyncio.sleep(max(0,duration_target-(now()-start)))
        await chats(batch,batch)
        sample.cancel()
        duration=now()-start
        print('PASS',round(duration,2),'seconds,',len(times),'messages x',capacity,'p50/p95 ms',round(statistics.median(times),3),round(statistics.quantiles(times,n=100)[94],3))
        print('Rust RSS initial/max/end MiB',*[round(x,3) for x in [mem[0],max(mem),mem[-1]]],'CPU s/%core',cpu()-c0,round(100*(cpu()-c0)/duration,3))
        await send(admin,'remove',id=23)
        await expect(users[23],'end')
        await send(admin,'lock',on=True)
        await expect(admin,'state',lambda m:m['locked'])
        extra=await login(fresh,'Extra')
        assert 'trancada' in (await expect(extra,'error'))['reason']
        await send(admin,'leave')
        assert await asyncio.wait_for(proc.wait(),6)==0
        print('PASS removal, lock, exit')
    finally:
        if sample:sample.cancel()
        if proc.returncode is None:
            proc.terminate()
            await proc.wait()
        await asyncio.gather(*(s.close() for s in users),return_exceptions=True)
if __name__=='__main__':asyncio.run(asyncio.wait_for(test(),duration_target+60))
