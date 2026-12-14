// Only for the disposable GitHub Actions emulator. Exercise the installed APK,
// the normal Android consent UI and decoding by a second local WebRTC peer.
import {execFileSync} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
const adb = (...args) => execFileSync('adb',['-e',...args],{encoding:'utf8',timeout:18000}).trim();
const shell = (...args) => adb('shell',...args);
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(shell('getprop','ro.boot.qemu') || shell('getprop','ro.kernel.qemu'),'1');
const app = 'app.lume.mobile.beta11';
const until = async (fn,label,ms=20000) => {
  const end = Date.now()+ms;
  while(Date.now()<end){
    const result=await fn();
    if(result)return result;
    await wait(400);
  }
  throw Error('Timeout: '+label);
};
shell('am','start','-W','-n',app+'/app.lume.mobile.MainActivity');
const pid = shell('pidof',app);
adb('forward','tcp:9222','localabstract:webview_devtools_remote_'+pid);
const page = await until(async()=>{
  try {
    const data = await (await fetch('http://127.0.0.1:9222/json')).json();
    return data.find(p => p.url.startsWith('https://localhost/'));
  } catch { return false; }
},'WebView do Lume');
const ws=new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok,fail)=>{ws.onopen=ok;ws.onerror=fail});
let seq=0;
function evaluate(expression){
  return new Promise((resolve,reject)=>{
    const id=++seq;
    const timer=setTimeout(()=>reject(Error('WebView timeout')),30000);
    ws.onmessage=({data})=>{
      const message=JSON.parse(data);
      if(message.id!==id)return;
      clearTimeout(timer);
      const {result,exceptionDetails}=message.result;
      if(exceptionDetails)reject(Error(exceptionDetails.exception?.description||exceptionDetails.text));
      else resolve(result.value);
    };
    ws.send(JSON.stringify({id,method:'Runtime.evaluate',params:{
      expression,returnByValue:true,awaitPromise:true,userGesture:true
    }}));
  });
}
async function consent(camera){
  let dropdown=false;
  await until(async()=>{
    shell('uiautomator','dump','/sdcard/lume.xml');
    const xml=shell('cat','/sdcard/lume.xml');
    const nodes=[...xml.matchAll(/<node [^>]+/g)].map(([tag])=>{
      const field=k=>tag.match(new RegExp(' '+k+'="([^"]*)"'))?.[1]||'';
      return {text:field('text'),id:field('resource-id'),pkg:field('package'),
        rect:field('bounds').match(/\d+/g)?.map(Number),type:field('class')};
    }).filter(n=>/^(com\.android\.systemui|com\.(google\.)?android\.permissioncontroller|android)$/.test(n.pkg));
    const tap=n=>{
      const [x,y,u,v]=n.rect;
      shell('input','tap',String((x+u)>>1),String((y+v)>>1));
    };
    // A cold, CPU-limited emulator sometimes shows a launcher ANR over the consent dialog.
    if(nodes.some(n=>n.pkg==='android' && n.text.includes("isn't responding"))){
      const waitButton=nodes.find(n=>n.pkg==='android' && n.text==='Wait');
      if(waitButton){tap(waitButton);await wait(1500);return}
    }
    if(camera){
      const grant=nodes.find(n=>n.id.endsWith('permission_allow_foreground_only_button'));
      if(grant){tap(grant);return true}
    }else{
      const whole=nodes.find(n=>/^(share )?(entire screen|whole screen)$/i.test(n.text));
      const spinner=nodes.find(n=>n.type.endsWith('Spinner')||/^(share )?(one app|a single app|a single application|single app)$/i.test(n.text));
      if(whole && dropdown){tap(whole);dropdown=false;return}
      if(!whole && spinner && !dropdown){tap(spinner);dropdown=true;return}
      const yes=nodes.find(n=>n.id==='android:id/button1'||/^(start now|share screen|start recording|share)$/i.test(n.text));
      if(yes){tap(yes);return true}
    }
    console.log('System dialog',nodes.map(n=>n.text).filter(Boolean).slice(-7));
  },'Android consent',60000);
}
try {
  console.log(await evaluate('navigator.userAgent'));
  await evaluate(`window.issues=[];window.pcmPeak=0;window.pcmCount=0;
    addEventListener('message',e=>{
      if(!(e.data instanceof ArrayBuffer)||e.data.byteLength<20||new DataView(e.data).getUint32(0,true)!==0x314d4350)return;
      window.pcmCount++;
      const samples=new Int16Array(e.data,20);
      for(let i=0;i<samples.length;i+=16)window.pcmPeak=Math.max(window.pcmPeak,Math.abs(samples[i]));
    });
    addEventListener('unhandledrejection',e=>issues.push(String(e.reason)));
    addEventListener('message',e=>{if(e.data instanceof ArrayBuffer && !window.frameInfo)
      window.frameInfo=[!!e.source,e.data.byteLength]});
    true`);
  await until(()=>evaluate("document.documentElement.classList.contains('mobile')"),'mobile client ready');
  await evaluate(`window.byId=id=>document.getElementById(id);
    window.click=id=>byId(id).click();
    byId('room').hidden=false;byId('lobby').hidden=true;
    window.realScreen=mobileLume.screen;
    mobileLume.screen=opts=>realScreen(opts).then(s=>window.screenMedia=s);
    true`);
  for(const compat of [false,true]){
    await evaluate("click('camera')");
    await until(()=>evaluate("byId('videoInput').options.length>1"),'camera list');
    await evaluate(`if(${compat}){click('compatCamera');byId('videoInput').value='environment'}
      click('testVideo')`);
    if(!compat)await consent(true);
    await until(()=>evaluate("byId('preview').videoWidth>0 && !byId('publishVideo').disabled"),'camera preview');
    console.log('Camera',compat?'CameraX':'WebView',await evaluate(`window.cameraMedia=byId('preview').srcObject;
      [byId('preview').videoWidth,byId('preview').videoHeight,!!cameraMedia.lumeRelease]`));
    if(compat)assert.equal(await evaluate("!!cameraMedia.lumeRelease && Math.min(byId('preview').videoWidth,byId('preview').videoHeight)<=480"),true);
    await evaluate("click('publishVideo')");
    assert.equal(await evaluate("byId('camera').getAttribute('aria-pressed')"),'true');
    if(!compat)await evaluate("click('camera');click('stopVideo')");
    await wait(600);
  }
  await evaluate("click('share');byId('mobileSize').value='1080';byId('mobileRate').value='60';click('mobileSound');click('startProjection')");
  await consent(true);
  await consent(false);
  await until(()=>evaluate("!!window.screenMedia && !byId('sending').hidden"),'screen frames');
  console.log('Projection started',await evaluate("byId('sending').textContent"));
  assert.equal(await evaluate("screenMedia.getAudioTracks()[0]?.readyState"),'live');
  await evaluate(`(async()=>{
    const a=window.tx=new RTCPeerConnection(),b=window.rx=new RTCPeerConnection();
    for(const media of [cameraMedia,screenMedia])a.addTrack(media.getVideoTracks()[0],media);
    a.addTrack(screenMedia.getAudioTracks()[0],screenMedia);
    const gather=async pc=>{
      await pc.setLocalDescription();
      if(pc.iceGatheringState!=='complete')await new Promise(ok=>pc.onicegatheringstatechange=()=>{
        if(pc.iceGatheringState==='complete')ok();
      });
      return pc.localDescription;
    };
    await b.setRemoteDescription(await gather(a));await a.setRemoteDescription(await gather(b));
    // Consume the received track like the real player. Some WebViews skip
    // playout (and report zero totalAudioEnergy) without an attached sink.
    window.monitorAudio=document.createElement('audio');
    monitorAudio.srcObject=new MediaStream([b.getReceivers().find(r=>r.track.kind==='audio').track]);
    document.body.append(monitorAudio);
    monitorAudio.play().catch(e=>window.issues.push(e.name));
    window.screenCount=async()=>[...(await b.getReceivers()[1].getStats()).values()].find(s=>s.type==='inbound-rtp')?.framesDecoded;
    window.frames=async()=>[...(await rx.getStats()).values()].filter(s=>s.type==='inbound-rtp' && s.kind==='video').map(s=>[s.framesDecoded,s.frameWidth,s.frameHeight]);
  })()`);
  await until(async()=>{
    await evaluate("document.body.style.opacity=document.body.style.opacity==='0.9'?'1':'0.9'");
    const counts=await evaluate('frames()');
    return counts.length===2&&counts.every(([n])=>n>=3);
  },'dual WebRTC video');
  console.log('Decoded streams [frames, width, height]',await evaluate('frames()'));
  await evaluate(`window.audioStats=async()=>[...(await rx.getStats()).values()]
    .filter(s=>s.type==='inbound-rtp' && s.kind==='audio')
    .map(s=>[s.packetsReceived,s.totalAudioEnergy])`);
  shell('cmd','media_session','volume','--stream','3','--set','12');
  shell('am','start','-W','-n','test.lume.tone/.Tone');
  await until(async()=> (await evaluate('audioStats()')).some(([packets])=>packets>10),'audio packets');
  await wait(3600);
  console.log('PCM [packets, peak]',await evaluate('[pcmCount,pcmPeak]'));
  console.log('Audio sender, receiver and player',await evaluate(`(async()=>[
    [...(await tx.getStats()).values()].filter(s=>s.kind==='audio' && s.type==='media-source').map(s=>[s.totalAudioEnergy,s.totalSamplesDuration]),
    [...(await rx.getStats()).values()].filter(s=>s.kind==='audio' && s.type==='inbound-rtp').map(s=>[s.bytesReceived,s.totalSamplesReceived,s.totalSamplesDuration]),
    [monitorAudio.paused,monitorAudio.currentTime],window.issues
  ])()`));
  const sound=await evaluate('audioStats()');
  console.log('Playback receiver [packets, energy]',sound);
  assert.ok(sound.some(([,energy])=>energy>0.00001),'Áudio sem energia mensurável no emulador.');
  // The system screen (not a camera) should keep moving while Lume is backgrounded.
  shell('am','start','-W','-a','android.settings.SETTINGS');
  await wait(1500);
  const before=await evaluate('screenCount()');
  await until(async()=>{
    shell('input','swipe','270','790','270','240','450');
    return (await evaluate('screenCount()'))>before;
  },'screen in background',12000);
  console.log('Decoded screen frames while Settings was open',before,await evaluate('screenCount()'));
  shell('am','start','-W','-n',app+'/app.lume.mobile.MainActivity');
  await wait(600);
  await evaluate("tx.close();rx.close();click('share');click('camera');click('stopVideo')");
  assert.equal(await evaluate('screenMedia.active || cameraMedia.active'),false);
  await until(()=>!shell('dumpsys','activity','services',app).includes('ProjectionService'),'end projection');
  console.log('Video tracks and projection stopped');
} catch(e){
  console.log(await evaluate("[byId('videoError').innerText, byId('toast').innerText,window.issues,window.frameInfo]").catch(()=>null));
  throw e;
} finally {ws.close()}
