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
test('convites curtos, alias, protocolo e navegador',()=>{
 const link='https://hello.trycloudflare.com/#i=Draco.abcdABCD0123-_89';
 assert.deepEqual(invitation('lume://join/'+encodeURIComponent(link)),invitation(link));
 assert.throws(()=>invitation('https://hello.trycloudflare.com/#i=Draco'));
 assert.throws(()=>invitation('lume://join/'+encodeURIComponent('https://invalid.example/#i=Draco.abcdABCD0123-_89')));
});
test('UHD, nativa, ultrawide e limite independente',async()=>{
 const {sizing}=await import('../web/capture.js');
 for(const h of [480,720,1080,1440,2160,0]){
  const p={height:h,fps:120,bitrate:14};
  assert.equal(target(p,2).rate,14000000);
  assert.equal(target(p,1).height,360);
  Object.assign(prefs,p);
  await sizing({applyConstraints:async c=>{
   assert.equal(c.width,undefined);assert.equal(c.height?.max,h||undefined);
   assert.equal(c.frameRate.max,120);
  }});
 }
});
import {summarize} from '../web/diagnostics.js';
test('relatório de RTP, unidades decimais e exclusão de dados privados',()=>{
 const video={type:'outbound-rtp',kind:'video',id:'private-track',timestamp:1,bytesSent:2000,codecId:'c',framesEncoded:50,totalEncodeTime:.25};
 const data=new Map([['t',video],['c',{mimeType:'video/VP9'}],['pair',{type:'candidate-pair',nominated:true,state:'succeeded',localCandidateId:'secret',currentRoundTripTime:.125}],['secret',{address:'192.0.2.5',candidateType:'relay'}]]);
 const first=summarize(data);
 assert.equal(first.report.up.Mbps,undefined);
 video.timestamp+=2000;video.bytesSent+=2000000;
 const {report}=summarize(data,first.samples);
 assert.equal(report.tracks[0].Mbps,8);assert.equal(report.tracks[0].MBps,1);
 assert.equal(report.tracks[0].encodeMs,5);assert.equal(report.route,'TURN');assert.equal(report.rttMs,125);
 assert.doesNotMatch(JSON.stringify(report),/private-track|secret|192\.0\.2/);
});

import {handoff} from '../web/handoff.js';
function simulate(){
 let visible=true,queued,events=[];
 const flow=handoff({visible:()=>visible,open:()=>events.push('open'),download:()=>events.push('download'),
  count:n=>{if(n)events.push(n)},schedule:fn=>{queued=fn;return 1},cancel:()=>queued=null});
 flow.start();
 return {...flow,events,hide:()=>visible=false,step:()=>queued?.(),finish:()=>{for(let i=0;i<10;i++)queued?.()}};
}
test('convite aguarda seis segundos e encaminha para downloads uma vez',()=>{
 const flow=simulate();flow.finish();
 assert.deepEqual(flow.events,[6,'open',5,4,3,2,1,'download']);
});
test('convite respeita abertura do app, cancelamento, nova tentativa e entrada web',()=>{
 for(const action of ['hide','stop','retry']){
  const flow=simulate();flow.step();flow[action]();flow.finish();
  assert.equal(flow.events.includes('download'),false);
 }
 const web=simulate();web.stop();web.finish();assert.deepEqual(web.events,[]);
});
