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

test('Android mantém o envio em RGBA quando o decodificador H.264 recusa o formato',async t=>{
  const {plugin,frame,mobile,stopped,ack}=setup(t);
  class Decoder {
    state='unconfigured';
    configure(){throw Error('formato incompatível')}
    close(){this.state='closed'}
  }
  for(const [key,value] of Object.entries({VideoDecoder:Decoder,EncodedVideoChunk:class {}})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key]);
    globalThis[key]=window[key]=value;
  }
  let fallbacks=0;
  plugin.fallback=async({id})=>{fallbacks++;queueMicrotask(()=>frame(id))};
  plugin.start=async({id,hardware,height,fps})=>{
    assert.deepEqual([hardware,height,fps],[true,2160,120]);
    const packet=new Uint32Array([0x31435641,id,3840,2160,1,0]);
    window.dispatchEvent(new MessageEvent('message',{data:packet.buffer}));
  };
  const media=await mobile.screen({height:2160,fps:120});
  assert.equal(fallbacks,1);
  assert.equal(media.getVideoTracks()[0].readyState,'live');
  assert.deepEqual(ack,[1,1]);
  stop(media);
  assert.deepEqual(stopped,[1]);
});

test('Áudio de aplicativos limita a fila e preserva os dois canais',async t=>{
  const vm=await import('node:vm');
  const {readFileSync}=await import('node:fs');
  let player;
  vm.runInNewContext(readFileSync(new URL('../web/pcm.js',import.meta.url),'utf8'),{
    AudioWorkletProcessor:class {port={}},
    registerProcessor(name,Processor){assert.equal(name,'lume-pcm');player=new Processor()}
  });
  player.port.onmessage({data:new Float32Array(16384).fill(.25)});
  player.port.onmessage({data:[.5,-.5,NaN,.75]});
  const a=new Float32Array(8192),b=new Float32Array(8192);
  player.process([],[[a,b]]);
  assert.deepEqual([a.at(-2),b.at(-2),a.at(-1),b.at(-1)],[.5,-.5,0,.75]);
  assert.equal(player.n,0);
});
