const {app, BrowserWindow}=require('electron');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const dir=process.env.LUME_QA_DIR;
require('node:process').kill(Number(process.env.LUME_X_PID),0);assert.ok(dir&&process.env.XAUTHORITY===dir+'/qa.cookie'&&process.env.DISPLAY==='127.0.0.1:133');
app.setPath('userData',dir+'/profile');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const all=[];
function sound(f=440,name='Teste440'){
 const p=spawn('/usr/bin/pacat',['--raw','--playback','--device=qa','--client-name='+name,'--format=float32le','--rate=48000','--channels=2','--latency-msec=60'],{stdio:['pipe','ignore','inherit']});
 all.push(p);const b=Buffer.alloc(4800*8);
 for(let i=0;i<4800;i++){
  const v=.15*Math.sin(2*Math.PI*f*i/48000);b.writeFloatLE(v,8*i);b.writeFloatLE(v,8*i+4);
 }
 p.stdin.on('error',()=>{});
 function write(){while(p.stdin.writable&&p.stdin.write(b)){}}
 p.stdin.on('drain',write);write();
}
app.once('browser-window-created',(_,win)=>{
 const wc=win.webContents;
 const read=fn=>wc.executeJavaScript('('+String(fn)+')()',true);
 const poll=async fn=>{
  for(let i=0;i<100;i++){if(await read(fn))return;await delay(65)}
  throw Error('Timeout '+fn);
 };
 wc.on('console-message',d=>console.log('UI',d.message?.slice(0,180)));
 wc.once('did-finish-load',async()=>{
  try{
   await poll(()=>!!window.lume);
   const instrument=()=>{
    window.peerInfo=[];
    window.RTCPeerConnection=class extends window.RTCPeerConnection{
     constructor(config){
      super(window.requireRelay?{...config,iceTransportPolicy:'relay'}:config);window.peerInfo.push(this);
      console.log('ICE services '+config.iceServers.length);
      this.addEventListener('icecandidate',e=>console.log('candidate '+e.candidate?.type+' '+e.candidate?.protocol));
      this.addEventListener('icecandidateerror',e=>console.log('ICE problem '+e.errorText));
      this.addEventListener('icegatheringstatechange',()=>console.log('gather '+this.iceGatheringState));
      this.addEventListener('signalingstatechange',()=>console.log('signal '+this.signalingState));
     }
    }
   };
   if(process.env.LUME_LOCAL_TURN_PORT)await read(()=>window.requireRelay=true);
   await read(instrument);
   await read(()=>{
    window.WebSocket=class extends window.WebSocket{
      constructor(...args){super(...args);window.qaSocket=this}
    };
    window.qaCaptured=[];
    const original=navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getDisplayMedia=async opts=>{
     const x=await original(opts);window.qaCaptured.push(x);return x
    };
    const orig=AudioContext.prototype.createMediaStreamDestination;
    AudioContext.prototype.createMediaStreamDestination=function(){
     const result=orig.call(this);window.qaDest=result;return result;
    };
    document.querySelector('#name').value='Ensaio';
    document.querySelector('#route').value='local';
    document.querySelector('#online').click();
   });
   await poll(()=>!document.querySelector('#room').hidden);
   await read(()=>{document.querySelector('#options').click();const p=document.querySelector('#preset');p.value='high';p.dispatchEvent(new Event('change'));document.querySelector('#save').click()});
   await read(()=>document.querySelector('#invite').click());
   const url=await read(()=>document.querySelector('#link').value);
   await read(()=>document.querySelector('#close').click());
   const guest=new BrowserWindow({width:740,height:540,x:1160,y:490,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true}});
   guest.webContents.on('console-message',m=>console.log('Guest',m.message?.slice(0,100)));
   await guest.loadURL(url);
   const other=fn=>guest.webContents.executeJavaScript('('+String(fn)+')()',true);
   if(process.env.LUME_LOCAL_TURN_PORT)await other(()=>window.requireRelay=true);
   await other(instrument);
   await other(()=>{document.querySelector('#name').value='Receptor';document.querySelector('#online').click()});
   await poll(()=>!!document.querySelector('#queue button.primary'));
   await read(()=>document.querySelector('#queue button.primary').click());
   const pattern=new BrowserWindow({width:250,height:140,x:10,y:10,frame:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
   await pattern.loadURL('data:text/html,'+encodeURIComponent('<title>QA Lume</title><body style="background:blue"><script>let n=0;setInterval(()=>document.body.style.background=++n%2?"#00ff00":"#ff0000",100)</script>'));
   sound();sound(880,'DiscordQA');sound(660,'Loja');await delay(900);win.focus();
   await read(()=>document.querySelector('#share').click());
   await poll(()=>!!document.querySelector('#sources button'));
   console.log('picker',await read(()=>Array.from(document.querySelectorAll('#sources button'),n=>n.title)));
   await read(()=>{document.querySelector('#sources button').click();const x=document.querySelector('#audioMode');x.value='omit';x.dispatchEvent(new Event('change'))});
   await poll(()=>!!document.querySelector('#apps input'));
   const sources=await read(()=>Array.from(document.querySelectorAll('#apps label'),x=>[x.innerText,x.querySelector('input').checked]));
   console.log('Sources',sources);
   assert.ok(sources.find(x=>x[0].includes('DiscordQA')&&x[1]));
   assert.ok(sources.find(x=>x[0].includes('Teste440')&&!x[1]));
   await read(()=>{for(const x of document.querySelectorAll('#apps label'))if(x.innerText.includes('Loja'))x.querySelector('input').click();document.querySelector('#go').click()});
   await poll(()=>document.querySelector('#grid video')?.videoWidth>0);
   assert.equal(await read(()=>document.querySelector('#sending').textContent),'Tela com áudio');
   console.log('capture',await read(()=>{const v=document.querySelector('#grid video');return [v.videoWidth,v.videoHeight,window.qaCaptured[0].getVideoTracks()[0].readyState,window.qaDest?.stream.getAudioTracks()[0].readyState]}));
   await delay(450);
   await other(()=>document.querySelector('.watch').click());
   const result=await read(async()=>{
    const v=document.querySelector('#grid video'),t=window.qaDest,ctx=new AudioContext(),src=ctx.createMediaStreamSource(t.stream);
    const meter=ctx.createAnalyser();meter.fftSize=2048;src.connect(meter);
    await ctx.resume();
    const samples=new Float32Array(2048);let peak=0;
    const frames=v.getVideoPlaybackQuality().totalVideoFrames;
    for(let i=0;i<20;i++){
     await new Promise(r=>setTimeout(r,100));meter.getFloatTimeDomainData(samples);
     peak=Math.max(peak,...samples);
    }
    await ctx.close();
    return {peak,frames:v.getVideoPlaybackQuality().totalVideoFrames-frames};
   });
   console.log('real frames / audio peak',result);
   assert.ok(result.frames>0);assert.ok(result.peak>.02);
   await delay(2500);
   console.log('Remote',await other(()=>[document.querySelector('#grid video')?.videoWidth,document.querySelector('#grid video')?.videoHeight,document.querySelector('.signal')?.innerText,document.querySelector('.tileStats')?.innerText]));
   console.log('Stats',await other(async()=>{const pc=window.peerInfo[0];const s=await pc.getStats();return [pc.iceConnectionState,pc.signalingState,pc.connectionState,pc.localDescription?.sdp.length,pc.remoteDescription?.sdp.length,Array.from(s.values()).filter(r=>r.type.endsWith('candidate')).map(r=>[r.type,r.candidateType,r.protocol])]}));
   const playback=await other(async()=>{
    const pc=window.peerInfo[0],t=pc.getTransceivers()[2].receiver.track;
    const context=new AudioContext({sampleRate:48000}),inlet=context.createMediaStreamSource(new MediaStream([t]));
    const meter=context.createAnalyser();meter.fftSize=8192;meter.smoothingTimeConstant=.2;inlet.connect(meter);
    await context.resume();
    const energy=new Float32Array(meter.frequencyBinCount);
    const video=document.querySelector('#grid video'),start=video.getVideoPlaybackQuality().totalVideoFrames,at=performance.now();
    await new Promise(r=>setTimeout(r,1550));meter.getFloatFrequencyData(energy);
    const fps=(video.getVideoPlaybackQuality().totalVideoFrames-start)*1000/(performance.now()-at);
    const db=f=>Math.round(energy[Math.round(f*meter.fftSize/context.sampleRate)]);
    const bands=[db(440),db(660),db(880)];await context.close();
    const slider=document.querySelector('.tile .fader input');slider.value=40;slider.dispatchEvent(new Event('input'));
    const sound=document.querySelectorAll('body > audio')[1],volume=sound.volume;
    const mute=document.querySelector('.tile .fader button');mute.click();const muted=sound.muted;mute.click();
    return {bands,volume,muted,unmuted:!sound.muted,fps,width:video.videoWidth,height:video.videoHeight};
   });
   console.log('Remote playback',JSON.stringify(playback));
   assert.equal(playback.width,1920);assert.equal(playback.height,1080);assert.ok(playback.fps>1);
   assert.ok(playback.bands[0]>-50&&playback.bands.slice(1).every(v=>v===null||v<playback.bands[0]-22));
   assert.ok(playback.muted&&playback.unmuted&&Math.abs(playback.volume-.32)<.001);
   guest.close();
   await read(()=>{window.oldQ=window.qaSocket;window.qaSocket.close()});
   await poll(()=>window.qaSocket!==window.oldQ&&!document.querySelector('#room').hidden&&document.querySelector('#roster .member'));
   const state=await read(()=>[window.qaCaptured[0].getVideoTracks()[0].readyState,window.qaDest.stream.getAudioTracks()[0].readyState,document.querySelectorAll('#grid video').length,window.qaCaptured.length]);
   console.log('after disconnect',state);
   assert.deepEqual(state,['ended','ended',0,1]);
   console.log('PASS isolated graphical capture, selected sound, automatic stop and recovery');
   all.forEach(p=>p.kill());pattern.close();app.quit();
  }catch(e){
   console.error(e.message,await read(()=>[document.querySelector('#toast')?.textContent,document.querySelector('#pickError')?.textContent,document.querySelector('#pickText')?.textContent]).catch(()=>[]));
   all.forEach(p=>p.kill());app.exit(1);
  }
 });
});
setTimeout(()=>{all.forEach(p=>p.kill());app.exit(2)},27000);
