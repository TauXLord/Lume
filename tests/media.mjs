// Standalone integration harness. No browser, display, mic or external service needed.
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import rtc from '@roamhq/wrtc';
import {Mesh} from '../web/rtc.js';

Object.assign(globalThis,{RTCPeerConnection:rtc.RTCPeerConnection,MediaStream:rtc.MediaStream});
globalThis.document={body:{append(){}},createElement(){return{play:()=>Promise.resolve(),pause(){},remove(){}}}};
const waitFor=async(test,label,ms=8500)=>{
  const start=Date.now();
  while(!test()){if(Date.now()-start>ms)throw Error('Tempo esgotado. '+label);await delay(25)}
};
const child=spawn(process.argv[2],['--no-open'],{stdio:['ignore','pipe','inherit']});
let out='';
child.stdout.on('data',b=>{out+=b.toString()});
async function member(url,name,key){
  const socket=new WebSocket('ws://'+url.host+'/ws',{origin:url.origin});
  const person={socket,events:[],send:m=>socket.send(JSON.stringify(m))};
  socket.on('message',raw=>{
    const m=JSON.parse(raw);person.events.push(m);
    if(m.t==='welcome'){
      person.id=m.id;
      person.mesh=new Mesh(m.id,m.ice,person.send,()=>{},console.log,()=>{});
    }
    if(m.t==='invite')person.invite=new URL(m.url);
    if(m.t==='signal')person.mesh.receive(m.from,m.data);
    if(m.t==='state'){person.state=m;person.mesh.sync(m.users)}
    if(m.t==='queue')person.queue=m.people;
    if(m.t==='end')person.mesh?.close();
  });
  await once(socket,'open');person.send({name,key:key||url.hash.slice(3),online:false});return person;
}
async function run(){
  await waitFor(()=>out.includes('#h='),'Inicialização',20000);
  const base=new URL(out.match(/http:\/\/127[^\s]+/)[0]);
  const page=await fetch(base.origin);
  assert.equal(page.status,200);
  assert.ok(page.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
  const html=await page.text();
  assert(!html.includes(base.hash.slice(3)));
  for(const name of ['app.js','rtc.js','lume.css','lume.svg','lago.png','lume.woff2']){
    const res=await fetch(base.origin+'/'+name);
    assert.equal(res.status,200);assert((await res.arrayBuffer()).byteLength>50);
  }
  const invalid=new WebSocket('ws://'+base.host+'/ws',{origin:'https://invalid.example'});
  const err=await new Promise(resolve=>invalid.on('error',resolve));
  assert.match(err.message,/403/);
  console.log('OK • arquivos incorporados e origem externa recusada');
  const a=await member(base,'Azul');
  await waitFor(()=>a.invite,'Criação');
  const notGuest=await member(a.invite,'Teste',base.hash.slice(3));
  await waitFor(()=>notGuest.events.some(m=>m.t==='error'),'Separação dos papéis');
  const b=await member(a.invite,'Verde');
  await waitFor(()=>a.queue?.length===1&&b.events.length,'Fila');
  assert.equal(b.events[0].pin,a.queue[0].pin);
  a.send({t:'chat',text:'Privado'});
  a.send({t:'admit',id:a.queue[0].id});
  await waitFor(()=>a.mesh.peers.size===1&&b.mesh?.peers.size===1,'Admissão');
  assert(!b.events.some(m=>m.t==='chat'));
  b.send({t:'chat',text:'Olá!'});
  await waitFor(()=>a.events.some(m=>m.t==='chat'&&m.text==='Olá!'),'Chat');
  console.log('OK • senhas distintas, código, fila, aprovação, chat');
  const ap=a.mesh.peers.get(b.id),bp=b.mesh.peers.get(a.id);
  {
    await waitFor(()=>ap.pc.remoteDescription&&bp.pc.remoteDescription&&ap.camera.getVideoTracks().length&&bp.camera.getVideoTracks().length,'Negociação SDP');
    assert.deepEqual(ap.pc.getTransceivers().map(t=>t.receiver.track.kind),['video','audio','audio','video']);
    assert.deepEqual(bp.pc.getTransceivers().map(t=>t.receiver.track.kind),['video','audio','audio','video']);
    for(const p of [ap,bp]){
      assert.equal(p.pc.signalingState,'stable');
      assert.equal(p.camera.getVideoTracks().length,1);
      assert.equal(p.video.getVideoTracks().length,1);
      assert.equal(p.video.getAudioTracks().length,0);
      assert.equal(p.sound.srcObject.getAudioTracks().length,1);
      assert.equal(p.audio.srcObject.getAudioTracks().length,1);
    }
    console.log('OK • oferta, resposta e 4 faixas de mídia em cada lado');
    const source=new rtc.nonstandard.RTCVideoSource();
    const [first,next,camera]=Array.from({length:3},()=>source.createTrack());
    a.mesh.outbound.set(b.id,2);
    a.mesh.update([first,null,null,camera]);
    await waitFor(()=>ap.pc.getTransceivers()[3].sender.track===camera,'Câmera simultânea');
    const before=ap.pc.localDescription.sdp;
    await a.mesh.switchScreen({track:next,audio:null});
    assert.equal(ap.pc.getTransceivers()[0].sender.track,next);
    assert.equal(ap.pc.localDescription.sdp,before);
    assert.equal(ap.pc.getTransceivers()[3].sender.track,camera);
    const ended=source.createTrack();ended.stop();
    await assert.rejects(a.mesh.switchScreen({track:ended,audio:null}));
    assert.equal(ap.pc.getTransceivers()[0].sender.track,next);
    for(const t of [first,next,camera])t.stop();
    console.log('OK • câmera simultânea, troca sem nova oferta, rollback');
    a.mesh.close();b.mesh.close();a.send({t:'leave'});await once(child,'exit');return;
  }
 }
run().then(()=>process.exit(0)).catch(e=>{child.kill();console.error(e);process.exit(1)});
