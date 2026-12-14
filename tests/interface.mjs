import test from 'node:test';
import assert from 'node:assert/strict';
import {prefs,person,invitation,code,profile} from '../web/settings.js';
import {adapt,target,quality,snapshot} from '../web/adaptive.js';
import {volume} from '../web/audio.js';
const key='a'.repeat(48),pin='b'.repeat(64);
test('convites com código ou URL',()=>{
 for(const base of ['https://abc-lume.trycloudflare.com','http://127.0.0.1:8080','https://192.168.1.15:35100']){
  const url=base+'/#i='+key+(base.includes('192.')?'&p='+pin:'');
  const value=invitation(url);
  assert.deepEqual(invitation(code(url)),value);
  assert.equal(value.origin,base);assert.equal(value.key,key);
 }
});
test('bloqueio de endereços, fragmentos e credenciais estranhos',()=>{
 for(const u of ['https://abc.trycloudflare.com.example/','https://google.com/','https://u:p@abc.trycloudflare.com/','https://192.168.1.15:35100/','http://192.168.1.2:8080/','https://abc.trycloudflare.com/abc','https://abc.trycloudflare.com/?a','http://127.0.0.1:22/']){
  assert.throws(()=>invitation(u+'#i='+key));
 }
 assert.throws(()=>invitation('L2-###'));
 assert.throws(()=>invitation('http://127.0.0.1:8080/#h='+key));
});
test('resoluções e frequências, destaque e prévia',()=>{
 for(const height of [480,720,1080])for(const fps of [30,60])for(const performance of ['eco','balance','high']){
  const p={height,fps,performance},v=target(p,2),w=target(p,1);
  assert.equal(v.height,height);assert.equal(v.fps,fps);
  assert.equal(w.height,360);assert.equal(w.fps,15);
  assert.ok(w.rate<=520000&&w.rate<v.rate);
 }
});
test('perdas, carga de CPU, recuperação e limites',()=>{
 assert.ok(adapt(1,0,0,'cpu')<1);
 assert.ok(adapt(.8,.12,25)<.8);
 assert.ok(adapt(.8,0,301)<.8);
 let r=1;for(let i=0;i<80;i++)r=adapt(r,.5,500);
 assert.equal(r,.24);for(let i=0;i<80;i++)r=adapt(r,0,20);
 assert.equal(r,1);
});
test('indicador de qualidade e estatísticas',()=>{
 const a=snapshot([{type:'candidate-pair',state:'succeeded',nominated:true,currentRoundTripTime:.04},{type:'inbound-rtp',kind:'video',frameHeight:1080,framesPerSecond:59}]);
 assert.equal(a.height,1080);assert.equal(a.rtt,40);assert.equal(a.fps,59);assert.equal(quality(a),'Boa');
 assert.equal(quality({...a,inLoss:.2}),'Ruim');assert.equal(quality({}),'Medindo');
});
test('mixagem independente e privacidade dos ajustes',()=>{
 prefs.calls=75;prefs.streams=80;
 person('ana').voice=40;person('ana').stream=50;
 assert.equal(volume('ana','voice',false),.3);assert.equal(volume('ana','stream',false),.4);
 person('ana').muteStream=true;
 assert.equal(volume('ana','stream',false),0);assert.equal(volume('ana','voice',false),.3);
 assert.equal(volume('bia','stream',false),.8);assert.equal(volume('bia','voice',true),0);
 assert.deepEqual(Object.keys(profile()).sort(),['avatar','name','note','status','t','user']);
});

import {capture} from '../web/capture.js';
import {microphone} from '../web/audio.js';

test('interrupção tardia da permissão de tela e microfone',async()=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');
 const win=globalThis.window;
 const shot=[];
 const stream={getTracks(){return [{stop:()=>shot.push('ended')}]}};
 const pending=[];
 const open=()=>new Promise(resolve=>pending.push(resolve));
 try{
  globalThis.window={};
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{getDisplayMedia:open,getUserMedia:open}}});
  for(const request of [s=>capture({mode:'none',surface:'window'},()=>{},()=>{},s),s=>microphone(()=>{},()=>{},s)]){
   const ctrl=new AbortController();
   const started=request(ctrl.signal);assert.equal(pending.length,1);
   ctrl.abort();pending.shift()(stream);
   await assert.rejects(started,e=>e.name==='AbortError');
  }
  assert.deepEqual(shot,['ended','ended']);
 }finally{
  if(old)Object.defineProperty(globalThis,'navigator',old);else delete globalThis.navigator;
  if(win)globalThis.window=win;else delete globalThis.window;
 }
});

import {createRequire} from 'node:module';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

if(process.platform==='darwin'){
 test('sessões e fluxo PCM no macOS via ponte nativa',async()=>{
  const req=createRequire(import.meta.url);
  const streams=req('../desktop/streams.cjs');
  const dir=mkdtempSync(join(tmpdir(),'lume-streams-'));
  const mock=join(dir,'mock-lume');
  writeFileSync(mock,`#!${process.execPath}
const [,,mode,pid]=process.argv;
if(mode==='--sessions'){
 console.log(JSON.stringify([
  {id:0,label:'Kernel • PID 0'},
  {id:${process.pid},label:'App • PID ${process.pid}'},
  {id:101,label:'Lume • PID 101'},
  {id:102,label:'Electron • PID 102'},
  {id:103,label:'Lume Helper • PID 103'},
  {id:201,label:'Google Chrome • PID 201'},
  {id:202,label:'Discord • PID 202'},
  {id:203,label:'Volume • PID 203'}
 ]));
}else if((mode==='--include'||mode==='--exclude')&&pid==='201'){
 process.stdout.write(Buffer.alloc(12,1));
 process.stdout.write(Buffer.alloc(12,2));
}
`,{mode:0o755});
  try{
   const list=await streams.sessions(mock);
   assert.deepEqual(list,[
    {id:201,label:'Google Chrome • PID 201'},
    {id:202,label:'Discord • PID 202'},
    {id:203,label:'Volume • PID 203'}
   ]);
   for(const excluded of [false,true]){
    const chunks=[];
    await new Promise(resolve=>{
     streams.open(mock,{id:201},excluded,(id,buf)=>{chunks.push([id,buf.length])},id=>{assert.equal(id,201);resolve()});
    });
    assert.deepEqual(chunks,[[201,8],[201,16]]);
   }
  }finally{
   rmSync(dir,{recursive:true,force:true});
  }
 });
}
