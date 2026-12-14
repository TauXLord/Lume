// The Linux flow of the desktop app: the room runs in a browser and the Rust
// core supplies preferences and application sound. Chromium uses its fake
// camera and screen, and a PulseAudio test tone plays as the "game".
// Usage: node tests/browser.mjs target/release/lume
import {spawn,execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');

const home=mkdtempSync(join(tmpdir(),'lume-browser-'));
// A temporary config folder hides the PulseAudio cookie and runtime link. Name both.
const server=/Server String: (\S+)/.exec(execFileSync('/usr/bin/pactl',['info'],{encoding:'utf8'}))[1];
const env={PULSE_SERVER:server.startsWith('/')?'unix:'+server:server,PULSE_COOKIE:join(process.env.HOME,'.config/pulse/cookie'),...process.env,XDG_CONFIG_HOME:home};
// A private IPC peer receives the real Rust publisher's activity. No account
// or live Discord service is used by this integration test.
env.XDG_RUNTIME_DIR=home;
env.LUME_DISCORD_APP_ID='1582104647492042813';
const activities=[];
const ipc=createServer(socket=>{
 let buf=Buffer.alloc(0);
 socket.on('data',chunk=>{
  buf=Buffer.concat([buf,chunk]);
  while(buf.length>=8){
   const op=buf.readUInt32LE(),end=8+buf.readUInt32LE(4);
   if(buf.length<end)return;
   const body=JSON.parse(buf.subarray(8,end));
   buf=buf.subarray(end);
   if(op===0)assert.equal(body.client_id,env.LUME_DISCORD_APP_ID);
   else{
    assert.equal(body.cmd,'SET_ACTIVITY');
    activities.push(body.args.activity);
   }
   const response=Buffer.from(JSON.stringify(op===0?{evt:'READY'}:{cmd:body.cmd,nonce:body.nonce}));
   const header=Buffer.alloc(8);
   header.writeUInt32LE(1);header.writeUInt32LE(response.length,4);
   socket.write(Buffer.concat([header,response]));
  }
 });
});
ipc.listen(join(home,'discord-ipc-0'));
await once(ipc,'listening');
const core=spawn(process.argv[2],['--no-open'],{stdio:['ignore','pipe','inherit'],env});
const tone=spawn('/usr/bin/pacat',['--playback','--format=float32le','--rate=48000','--channels=2','--client-name=JogoDeTeste'],{stdio:['pipe','ignore','ignore']});
const block=Buffer.alloc(4800*8);for(let i=0;i<4800;i++){const v=Math.sin(i*2*Math.PI*330/48000)*.5;block.writeFloatLE(v,i*8);block.writeFloatLE(v,i*8+4)}
const feed=setInterval(()=>tone.stdin.write(block),100);
let browser;
try{
 const url=await new Promise((ok,fail)=>{let out='';const t=setTimeout(()=>fail(Error('núcleo')),15000);core.stdout.on('data',b=>{out+=b;const m=out.match(/http:\/\/127\.0\.0\.1:\d+\/#h=[a-f0-9]{48}/);if(m){clearTimeout(t);ok(m[0])}})});
 browser=await chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required','--auto-select-desktop-capture-source=Entire screen']});
 const ctx=await browser.newContext({viewport:{width:1220,height:810}});
 const a=await ctx.newPage();const errors=[];a.on('pageerror',e=>errors.push(e.message));
 await a.goto(url);
 await a.waitForSelector('#start:not([hidden])');
 await a.click('#profile');
 assert.equal(await a.locator('#register').count(),0);
 await a.fill('#display','Ana');await a.click('#saveProfile');
 assert.equal(await a.inputValue('#name'),'Ana');
 await a.selectOption('#route','local');await a.click('#action');
 await a.waitForSelector('#room:not([hidden])');
 await a.click('#options');
 await a.locator('#masters input').first().evaluate(input=>{
  input.value='65';input.dispatchEvent(new Event('input'));
 });
 await a.selectOption('#fps','24');
 await a.click('#sharing');
 assert.equal(await a.inputValue('#previewMode'),'off');
 assert.equal(await a.isChecked('#discord'),false);
 assert.equal(await a.isDisabled('#discordImage'),true);
 await a.check('#discord');
 await a.waitForFunction(()=>document.querySelector('#discordStatus').textContent.includes('enviada'),null,{timeout:12000});
 assert.equal(activities[0].type,0);
 assert.equal(activities[0].details,'Em chamada de voz');
 assert.deepEqual(activities[0].buttons,[{label:'Baixar Lume',url:'https://github.com/TauXLord/Lume/releases'}]);
 assert.deepEqual(activities[0].assets,{large_image:'lume',large_text:'Lume'});
 assert.ok(!activities[0].state);
 await a.uncheck('#discord');
 for(let n=0;n<50 && activities.at(-1)!==null;n++)await new Promise(r=>setTimeout(r,100));
 assert.equal(activities.at(-1),null);
 console.log('OK • atividade enviada e removida no IPC privado do teste');
 await a.selectOption('#previewMode','blur');
 await a.click('#doneSharing');
 await a.click('#close');
 await new Promise(r=>setTimeout(r,600));
 assert.equal(JSON.parse(readFileSync(join(home,'Lume','ajustes-v2.json'),'utf8')).name,'Ana');
 const saved=JSON.parse(readFileSync(join(home,'Lume','ajustes-v2.json'),'utf8'));
 assert.equal(saved.calls,65);assert.equal(saved.fps,24);
 console.log('OK • página conectada ao núcleo, preferências salvas pelo Rust');

 await a.click('#invite');const invite=await a.inputValue('#link');await a.click('#close').catch(()=>a.keyboard.press('Escape'));
 await a.keyboard.press('Escape');
 // Never reach GitHub in CI. Verify the actual navigation including the
 // absence of room secrets or referrer, then reopen the original invitation.
 const landing=await ctx.newPage();
 await landing.setViewportSize({width:375,height:690});
 const downloads='https://github.com/TauXLord/Lume/releases';
 let requests=0;
 await landing.route('https://github.com/**',async route=>{
  assert.equal(route.request().url(),downloads);
  assert.equal(route.request().headers().referer,undefined);
  requests++;
  await route.fulfill({status:200,contentType:'text/html',body:'downloads'});
 });
 await landing.goto(invite);
 await landing.waitForSelector('#redirect:not([hidden])',{timeout:5000});
 assert.ok(await landing.locator('#webNotice').isVisible());
 await landing.waitForURL(downloads,{timeout:12000});
 assert.equal(requests,1);
 await landing.goto(invite);
 await landing.waitForSelector('#handoff:not([hidden])');
 assert.match(await landing.textContent('#handoffText'),/Já instalou/);
 await landing.close();
 console.log('OK • convite abriu os downloads sem dados da sala e reabriu sem redirecionar');
 const denied=await ctx.newPage();await denied.goto(invite);
 await denied.click('#inBrowser');await denied.fill('#name','Caio');await denied.click('#action');
 await a.getByRole('button',{name:'Recusar Caio'}).click();
 await denied.waitForFunction(()=>document.querySelector('#reason').textContent.includes('recusou'));
 assert.equal(await denied.locator('#room').isVisible(),false);await denied.close();
 console.log('OK • pedido recusado sem abrir a sala');
 const b=await ctx.newPage();b.on('pageerror',e=>errors.push(e.message));
 await b.goto(invite);await b.waitForSelector('#handoff:not([hidden])');
 assert.match(await b.textContent('#handoff'),/Abrir no Lume/);assert.match(await b.textContent('#webNotice'),/desempenho menor/);await b.click('#inBrowser');await b.waitForSelector('#start:not([hidden])');
 await b.fill('#name','Bia');await b.click('#action');
 await a.waitForSelector('#queue .request');await a.click('#queue .request button.primary');
 await b.waitForSelector('#room:not([hidden])');
 console.log('OK • convidado aprovado');

 await b.evaluate(()=>{
  const create=AudioContext.prototype.createOscillator;
  window.shareNotifications=0;
  AudioContext.prototype.createOscillator=function(){
   const tone=create.call(this),start=tone.start.bind(tone);
   tone.start=(...args)=>{if(tone.frequency.value===784)window.shareNotifications++;start(...args)};
   return tone;
  };
 });
 await a.click('#share');await a.waitForSelector('#audioMode');
 const modes=await a.$$eval('#audioMode option',o=>o.map(x=>x.value));
 assert.ok(modes.includes('mix')&&modes.includes('omit'),'modos nativos '+modes);
 await a.selectOption('#audioMode','mix');
 const game=a.locator('#apps label',{hasText:'JogoDeTeste'});await game.waitFor();
 await game.locator('input').check();
 await a.click('#go');
 await a.waitForFunction(()=>document.getElementById('sending').textContent==='Tela com áudio',null,{timeout:15000});
 console.log('OK • tela com o som somente do aplicativo escolhido');

 await b.waitForFunction(()=>window.shareNotifications===1);
 await b.waitForFunction(()=>document.querySelector('#roster .still img')?.naturalWidth>0);
 assert.equal(await b.locator('#grid video').count(),0);
 await a.click('#options');await a.click('#sharing');await a.selectOption('#previewMode','off');
 await b.waitForFunction(()=>!document.querySelector('#roster .still'));
 await a.check('#discord');
 await a.waitForFunction(()=>document.querySelector('#discordStatus').textContent.includes('enviada'),null,{timeout:12000});
 assert.equal(activities.at(-1).type,3);
 assert.equal(activities.at(-1).details,'🔴 Transmitindo a tela ao vivo');
 assert.equal(activities.at(-1).assets.large_image,'lume');
 await a.uncheck('#discord');
 console.log('OK • transmissão usa Assistindo no Discord sem publicar a imagem');
 await a.click('#close');
 console.log('OK • prévia disponível sem assistir e removida ao ocultar');
 const watch=b.getByRole('button',{name:'Assistir'});await watch.first().click();
 const probe=async()=>b.evaluate(async()=>{
  const media=[...document.querySelectorAll('video,audio')].filter(m=>m.srcObject);
  const tracks=media.flatMap(m=>m.srcObject.getTracks()).filter(t=>t.readyState==='live');
  const video=media.find(m=>m.tagName==='VIDEO'&&m.videoWidth>0);
  const sound=tracks.filter(t=>t.kind==='audio');
  if(!video||!sound.length)return false;
  // Measure the received screen sound.
  const ctx=new AudioContext();const an=ctx.createAnalyser();an.fftSize=2048;
  for(const t of sound)ctx.createMediaStreamSource(new MediaStream([t])).connect(an);
  let peak=0;const d=new Float32Array(an.fftSize);
  for(let i=0;i<20;i++){await new Promise(r=>setTimeout(r,50));an.getFloatTimeDomainData(d);for(const v of d)peak=Math.max(peak,Math.abs(v))}
  ctx.close();return peak>.05&&{w:video.videoWidth,h:video.videoHeight,peak};
 });
 let r=false;for(let i=0;i<30&&!r;i++){r=await probe();if(!r)await new Promise(x=>setTimeout(x,1000))}
 assert.ok(r,'vídeo e som recebidos');
 await b.getByRole('button',{name:'Ajustar visualização'}).first().click();
 await b.getByRole('button',{name:'Ampliar visualização'}).first().click();
 assert.equal(await b.textContent('.zoomLevel'),'125%');
 await b.click('.zoomReset');
 assert.equal(await b.textContent('.zoomLevel'),'100%');
 console.log(`OK • convidada recebe vídeo ${r.w}x${r.h} e o som do aplicativo, pico ${r.peak.toFixed(2)}`);
 // Voice detection in Rust/WebAssembly, served by the core to both pages.
 for(const p of [a,b])assert.ok(await p.evaluate(()=>!!globalThis.lumeMedia?.make().voice),'WebAssembly carregado');
 console.log('OK • detecção de voz em Rust/WebAssembly nas duas páginas');

 // A cancelled picker must leave the old video and audio alive.
 await a.click('#swap');await a.selectOption('#audioMode','none');
 await a.evaluate(()=>{
  const video=document.querySelector('#grid video');
  window.oldShare=video.srcObject.getVideoTracks()[0];
  navigator.mediaDevices.getDisplayMedia=async()=>{throw new DOMException('cancelled','NotAllowedError')};
 });
 await a.click('#go');
 await a.waitForFunction(()=>document.querySelector('#toast').textContent.includes('cancelada'));
 assert.ok(await a.evaluate(()=>{
  delete navigator.mediaDevices.getDisplayMedia;
  return window.oldShare.readyState==='live' && window.oldShare===document.querySelector('#grid video').srcObject.getVideoTracks()[0];
 }));
 assert.ok(await probe(),'tela e som após cancelamento');
 console.log('OK • cancelamento da troca mantém o conteúdo anterior');

 // Swap the shared window without stopping: the guest keeps video and sound.
 await a.click('#swap');await a.waitForSelector('#picker:not([hidden])');
 await a.selectOption('#audioMode','mix');
 const again=a.locator('#apps label',{hasText:'JogoDeTeste'});await again.waitFor();
 await again.locator('input').check();
 const before=await a.evaluate(()=>document.querySelectorAll('#messages > div').length);
 await a.click('#go');
 await a.waitForFunction(()=>!document.getElementById('swap').hidden&&document.getElementById('sending').textContent==='Tela com áudio',null,{timeout:15000});
 let s2=false;for(let i=0;i<20&&!s2;i++){s2=await probe();if(!s2)await new Promise(x=>setTimeout(x,1000))}
 assert.ok(s2,'vídeo e som depois da troca');
 assert.equal(await a.evaluate(()=>document.querySelectorAll('#messages > div').length),before);
 console.log(`OK • troca de janela sem encerrar a transmissão, som pico ${s2.peak.toFixed(2)}`);
 assert.equal(await b.evaluate(()=>window.shareNotifications),1);
 await a.click('#camera');await a.click('#testVideo');
 await a.waitForFunction(()=>document.querySelector('#preview').videoWidth>0);
 assert.equal(await b.locator('#roster video.webcam').count(),0);
 await a.click('#publishVideo');
 await b.waitForFunction(()=>['#grid video','#roster video.webcam'].every(selector=>document.querySelector(selector)?.videoWidth>0));
 console.log('OK • prévia privada e recepção simultânea de webcam e tela');
 // Simulate the browser notifying the page that its captured window closed.
 await a.evaluate(()=>{
  const track=document.querySelector('#grid video').srcObject.getVideoTracks()[0];
  track.stop();track.dispatchEvent(new Event('ended'));
 });
 await b.waitForFunction(()=>!document.querySelector('#grid video')&&document.querySelector('#roster video.webcam')?.videoWidth>0);
 console.log('OK • encerramento da fonte mantém a webcam e a chamada');
 await a.click('#camera');await a.click('#stopVideo');
 await a.click('#leave');await a.click('#yes');
 await b.waitForSelector('#status:not([hidden])');
 assert.deepEqual(errors,[]);
 console.log('OK • sem erros de JavaScript');
 await browser.close();
 process.exitCode=0;
}catch(e){console.error(e);process.exitCode=1}
finally{clearInterval(feed);tone.kill();core.kill();ipc.close();await browser?.close().catch(()=>{});rmSync(home,{recursive:true,force:true})}
