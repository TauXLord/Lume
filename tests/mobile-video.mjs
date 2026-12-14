import test from 'node:test';
import assert from 'node:assert/strict';
import {androidVideo} from '../mobile/video.js';
import {capture} from '../web/capture.js';
import {stop} from '../web/audio.js';

function setup(t){
  const active=new EventTarget(), stopped=[], ack=[];
  let done;
  class Track extends EventTarget{
    readyState='live';
    writable=new WritableStream();
    stop(){this.readyState='ended'}
    getSettings(){return {}}
    dispatchEvent(e){super.dispatchEvent(e);if(e.type==='ended')this.onended?.()}
  }
  class Stream{
    constructor(tracks){this.tracks=tracks}
    getTracks(){return this.tracks}
    getAudioTracks(){return []}
    getVideoTracks(){return this.tracks}
  }
  class Frame{close(){}}
  const globals={window:active,MediaStream:Stream,MediaStreamTrackGenerator:Track,VideoFrame:Frame};
  for(const [key,value] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key]);
    globalThis[key]=value;
  }
  Object.assign(active,{MediaStreamTrackGenerator:Track,VideoFrame:Frame});
  const frame=(id,w=2)=>{
    const data=new Uint32Array([0x454d554c,id,w,2,0,1,2,3,4]);
    active.dispatchEvent(new MessageEvent('message',{data:data.buffer}));
  };
  const plugin={
    async addListener(_,cb){done=cb},async ack({id}){ack.push(id)},
    async stop({id}){stopped.push(id)},async start({id}){frame(id)}
  };
  const mobile=active.mobileLume=androidVideo(plugin);
  return {done,plugin,stopped,ack,frame,mobile};
}
test('Android envia a faixa de tela sem getDisplayMedia e encerra apenas uma vez',async t=>{
  const {done,stopped,ack}=setup(t);
  let ended=0;
  const s=await capture({mode:'none'},()=>ended++,assert.fail);
  assert.deepEqual(ack,[1]);
  assert.equal(s.audio,null);
  assert.equal(s.track.readyState,'live');
  done({id:1});s.close();
  assert.equal(ended,1);
  assert.equal(s.track.readyState,'ended');
  assert.deepEqual(stopped,[1]);
});
test('Sair durante o consentimento descarta a resposta tardia',async t=>{
  const {plugin,stopped,frame,ack,mobile}=setup(t);
  const controller=new AbortController();
  plugin.start=async()=>controller.abort();
  await assert.rejects(mobile.screen({signal:controller.signal}),/cancelada/);
  frame(1);
  assert.deepEqual(stopped,[1]);
  assert.deepEqual(ack,[]);
});
test('Recusa ou transmissão inválida permite tentar de novo e sair sem vazamento',async t=>{
  const {plugin,stopped,frame,ack,mobile}=setup(t);
  plugin.start=async()=>{throw Error('Recusada')};
  await assert.rejects(mobile.screen({}),/Recusada/);
  plugin.start=async({id})=>frame(id,20);
  await assert.rejects(mobile.screen({}),/receber o vídeo/);
  plugin.start=async({id})=>frame(id);
  const video=await mobile.screen({});
  window.dispatchEvent(new Event('pagehide'));
  stop(video);
  assert.deepEqual(stopped,[1,2,3]);
  assert.deepEqual(ack,[3]);
});

import {cameraControls} from '../web/camera.js';

function cameraUI(t){
  const {mobile}=setup(t);
  const nodes={};
  const getElementById=id=>nodes[id]??={addEventListener(){},open:true,hidden:false};
  const dom={getElementById};
  const old=Object.getOwnPropertyDescriptor(globalThis,'document');
  t.after(()=>old?Object.defineProperty(globalThis,'document',old):delete globalThis.document);
  globalThis.document=dom;
  cameraControls(assert.fail);
  getElementById('videoInput').value='user';
  getElementById('compatCamera').checked=true;
  return {mobile,nodes,getElementById};
}
test('Recusar a câmera não inicia a captura nem abre outra câmera',async t=>{
  const {mobile,nodes}=cameraUI(t);
  let requested=false;
  mobile.requestCamera=async()=>{throw Object.assign(Error('denied'),{code:'CAMERA_DENIED'})};
  mobile.camera=()=>{requested=true};
  await nodes.testVideo.onclick();
  assert.equal(requested,false);
  assert.equal(nodes.cameraSettings.hidden,false);
  assert.match(nodes.videoError.textContent,/Permita/);
  assert.equal(nodes.publishVideo.disabled,true);
  assert.equal(nodes.testVideo.disabled,false);
});
test('Fechar a prévia durante a permissão impede o início tardio da câmera',async t=>{
  const {mobile,nodes}=cameraUI(t);
  let requested=false;
  mobile.requestCamera=async()=>nodes.videoInput.onchange();
  mobile.camera=()=>{requested=true};
  await nodes.testVideo.onclick();
  assert.equal(requested,false);
  assert.equal(nodes.publishVideo.disabled,true);
});
