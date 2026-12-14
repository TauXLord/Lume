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

import {Mesh} from '../web/rtc.js';
import {mix} from '../web/audio.js';
import {load} from '../web/settings.js';

test('a segunda queda de conexão também agenda recuperação',t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const restore=globals({
  MediaStream:class {getTracks(){return []}},
  RTCPeerConnection:class {close(){}},
  document:{body:{append(){}},createElement(){return {pause(){},remove(){}}}}
 });
 try{
  const sent=[],mesh=new Mesh(1,[],m=>sent.push(m),()=>{},()=>{},()=>{});
  const p=mesh.connect(0);
  const change=state=>{p.pc.connectionState=state;p.pc.onconnectionstatechange()};
  change('disconnected');change('connected');
  t.mock.timers.tick(6000);assert.equal(sent.length,0);
  change('disconnected');t.mock.timers.tick(6000);
  assert.equal(sent.length,1);assert.equal(sent[0].t,'retry');
  mesh.close();t.mock.timers.tick(60000);assert.equal(sent.length,1);
 }finally{restore()}
});

function globals(values){
 const before=Object.getOwnPropertyDescriptors(globalThis);
 for(const [key,value] of Object.entries(values))Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
 return ()=>{for(const key of Object.keys(values))if(before[key])Object.defineProperty(globalThis,key,before[key]);else delete globalThis[key]};
}

test('perder uma fonte preserva a outra e libera a mistura só no final',async()=>{
 let packet,closed=0;
 const track={readyState:'live',stop(){this.readyState='ended'}};
 const remaining=[];
 const restore=globals({
  lume:{pcm:(_,f)=>{packet=f},audio:async()=>{},stopMix:async()=>{closed++}},
  AudioContext:class{
   audioWorklet={addModule:async()=>{}};
   async resume(){} async close(){}
   createMediaStreamDestination(){return {stream:{getTracks:()=>[track],getAudioTracks:()=>[track]}}}
  },
  AudioWorkletNode:class {connect(){}disconnect(){}}
 });
 try{
  const group=await mix([19,42],'mix',n=>remaining.push(n));
  packet(19,null);packet(19,null);
  assert.equal(group.track.readyState,'live');assert.equal(closed,0);
  packet(42,null);
  assert.equal(group.track.readyState,'ended');group.close();
  assert.equal(closed,1);assert.deepEqual(remaining,[1,0]);
 }finally{restore()}
});

test('preferências antigas incompletas conservam perfil, volume e 24 FPS',async()=>{
 const previous=structuredClone(prefs);
 const restore=globals({window:{lume:{prefs:true,load:async()=>({
  name:'Ana',fps:24,people:{'@bia':{voice:30},'@bad':null},sounds:[],gain:999
 })}}});
 try{
  await load();
  assert.equal(prefs.name,'Ana');assert.equal(prefs.fps,24);
  assert.equal(person('bia').voice,30);assert.equal(person('bia').stream,100);
  assert.equal(person('bad').stream,100);assert.equal(prefs.gain,180);
  assert.deepEqual(prefs.sounds,{});
 }finally{restore();Object.assign(prefs,previous)}
});

test('falha em um dos espectadores reverte tela e som de todos',async()=>{
 const mesh=new Mesh(0,[],()=>{},()=>{},()=>{},()=>{});
 const original={readyState:'live'},audio={},next={track:{readyState:'live'},audio:{}};
 mesh.tracks=[original,null,audio,null];
 for(const id of [1,2]){
  mesh.outbound.set(id,2);mesh.peers.set(id,{id,serial:Promise.resolve()});
 }
 mesh.apply=async p=>{
  if(p.id===2&&mesh.tracks[0]===next.track)throw Error('substituição recusada');
  p.current=mesh.tracks.slice();
 };
 await assert.rejects(mesh.switchScreen(next));
 for(const p of mesh.peers.values()){
  assert.equal(p.current[0],original);assert.equal(p.current[2],audio);
 }
});

import {activity,refreshMs} from '../web/sharing.js';
test('Discord só divulga contagem, convite ou imagem quando autorizados',()=>{
 const state={connected:true,clientId:'1582104647492042813',screen:true,participants:3,host:true,locked:false,
  invite:'https://sala.trycloudflare.com/#i=0123456789ABCDEF',frame:'https://sala.trycloudflare.com/preview/p.jpg',start:1};
 assert.equal(activity(state,{}),null);
 const basic=activity(state,{discord:true});
 assert.equal(basic.invite,null);assert.equal(basic.preview,null);assert.equal(basic.participants,null);
 const options={discord:true,discordCount:true,shareInvite:state.invite,publicFrame:true,previewMode:'blur'};
 const full=activity(state,options);
 assert.equal(activity({...state,invite:state.invite.replace('ABCDEF','uvwxyz')},options).invite,null);
 assert.equal(full.invite,state.invite);assert.equal(full.preview,state.frame);assert.equal(full.participants,3);
 for(const partial of [{host:false},{locked:true},{invite:'https://wrong.com/'},{invite:'http://127.0.0.1:3000/#h=secret'}]){
  const safe=activity({...state,...partial},options);
  assert.equal(safe.invite,null);assert.equal(safe.preview,null);
 }
 assert.equal(activity(state,{...options,private:true}),null);
 assert.equal(activity({...state,connected:false},options),null);
 assert.equal(activity({...state,screen:false,camera:true},options).mode,'camera');
 assert.equal(activity({...state,screen:false,watching:true},options).mode,'watch');
 assert.equal(activity({...state,screen:false},options).mode,'call');
 assert.equal(refreshMs,120000);
});
