// Native bridge of the Rust core: origin and key checks, preferences, LAN
// relay with a pinned certificate and, when PulseAudio is running, the
// capture of one application. Usage: node tests/bridge.mjs target/debug/lume
import {spawn,execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {mkdtempSync,statSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {WebSocket} from 'ws';

const exe=process.argv[2];
const home=mkdtempSync(join(tmpdir(),'lume-bridge-'));
const children=[];
// A temporary config folder hides the PulseAudio cookie and runtime link. Name both.
let pulseEnv={};
try{
 const server=/Server String: (\S+)/.exec(execFileSync('/usr/bin/pactl',['info'],{encoding:'utf8'}))?.[1];
 if(server)pulseEnv={PULSE_SERVER:server.startsWith('/')?'unix:'+server:server,PULSE_COOKIE:join(process.env.HOME||'','.config/pulse/cookie')};
}catch{}
function core(){
 const child=spawn(exe,['--no-open'],{stdio:['ignore','pipe','inherit'],env:{...pulseEnv,...process.env,XDG_CONFIG_HOME:home}});
 children.push(child);let out='';
 return new Promise((ok,fail)=>{
  const t=setTimeout(()=>fail(Error('Inicialização')),20000);
  child.stdout.on('data',b=>{out+=b;const m=out.match(/http:\/\/127\.0\.0\.1:\d+\/#h=([a-f0-9]{48})/);if(m){clearTimeout(t);const u=new URL(m[0]);ok({origin:u.origin,key:m[1],child})}});
 });
}
function open(url,origin){
 const ws=new WebSocket(url,{origin});ws.binaryType='arraybuffer';
 const inbox=[];ws.on('message',(d,bin)=>inbox.push(bin?d:JSON.parse(d.toString())));
 return new Promise((ok,fail)=>{ws.once('open',()=>ok({ws,inbox}));ws.once('unexpected-response',(_q,r)=>fail(Error('HTTP '+r.statusCode)));ws.once('error',fail)});
}
async function until(fn,label,ms=8000){const s=Date.now();for(;;){const v=fn();if(v)return v;if(Date.now()-s>ms)throw Error('Tempo esgotado: '+label);await delay(20)}}
async function bridge(c){
 const b=await open(c.origin.replace('http','ws')+'/native',c.origin);
 b.ws.send(JSON.stringify({key:c.key}));
 b.ready=await until(()=>b.inbox.find(m=>m.t==='ready'),'ready');
 let seq=0;
 b.call=async(op,args)=>{const id=++seq;b.ws.send(JSON.stringify(args===undefined?{id,op}:{id,op,args}));const r=await until(()=>b.inbox.find(m=>m.id===id),op);if(!r.ok)throw Error(r.error);return r.value};
 return b;
}
try{
 const a=await core();
 await assert.rejects(open(a.origin.replace('http','ws')+'/native','http://127.0.0.1:1'),/HTTP 403/);
 const bad=await open(a.origin.replace('http','ws')+'/native',a.origin);
 bad.ws.send(JSON.stringify({key:'0'.repeat(48)}));
 await until(()=>bad.ws.readyState===WebSocket.CLOSED,'chave recusada');
 assert.ok(!bad.inbox.some(m=>m.t==='ready'));
 const n=await bridge(a);
 assert.equal(n.ready.shell,'browser');assert.equal(n.ready.prefs,true);assert.equal(n.ready.restart,false);
 assert.deepEqual(n.ready.features,[]);assert.equal(n.ready.directory,'');
 await assert.rejects(n.call('vault',{op:'read'}),/indisponível/);
 await assert.rejects(n.call('remote',{op:'me'}),/Diretório/);
 const m=await n.call('metrics');
 assert.ok(m.workingSetMiB>0&&m.processes>=1&&m.version,'métricas '+JSON.stringify(m));
 console.log('OK • origem e chave conferidas pelo núcleo');

 assert.deepEqual(await n.call('load'),{});
 await n.call('save',{name:'Ana',people:{'@ana':{voice:80}}});
 assert.deepEqual(await n.call('load'),{name:'Ana',people:{'@ana':{voice:80}}});
 const file=join(home,'Lume','ajustes-v2.json');
 assert.equal(statSync(file).mode&0o777,0o600);
 await assert.rejects(n.call('save',{big:'x'.repeat(140000)}),/grandes/);
 await assert.rejects(n.call('save',[1,2]),/grandes|inválidas/);
 assert.equal(JSON.parse(readFileSync(file,'utf8')).name,'Ana');
 assert.ok(Array.isArray(await n.call('interfaces')));
 await assert.rejects(n.call('restart'),/indisponível/);
 await assert.rejects(n.call('relay',{origin:'https://8.8.8.8:4000',pin:'a'.repeat(64)}),/inválida/);
 console.log('OK • preferências, permissões do arquivo e operações recusadas');

 // LAN room on the loopback (debug builds only) and a guest through core B.
 const host=await open(a.origin.replace('http','ws')+'/ws',a.origin);
 host.ws.send(JSON.stringify({name:'Anfitriao',key:a.key,lan:'127.0.0.1'}));
 const invite=new URL((await until(()=>host.inbox.find(m=>m.t==='invite'),'convite')).url);
 const [,key,pin]=/^#i=([A-Za-z0-9_-]{16})&p=([0-9a-f]{64})$/.exec(invite.hash);
 const b=await core(),nb=await bridge(b);
 const wrong=await nb.call('relay',{origin:invite.origin,pin:'0'.repeat(64)});
 const w=await open(wrong.replace('http','ws')+'/ws',b.origin);
 w.ws.send(JSON.stringify({name:'Intruso',key}));
 const refused=await until(()=>w.inbox.find(m=>m.t==='error'),'certificado recusado');
 assert.match(refused.reason,/rede local/);
 assert.ok(!host.inbox.some(m=>m.t==='queue'&&m.people.length));
 await assert.rejects(open(b.origin.replace('http','ws')+'/relay/'+'f'.repeat(48)+'/ws',b.origin),/HTTP 403/);
 const url=await nb.call('relay',{origin:invite.origin,pin});
 await assert.rejects(open(url.replace('http','ws')+'/ws','http://127.0.0.1:9'),/HTTP 403/);
 const g=await open(url.replace('http','ws')+'/ws',b.origin);
 g.ws.send(JSON.stringify({name:'Convidado',key}));
 const pending=await until(()=>g.inbox.find(m=>m.t==='pending'),'pedido');
 const queue=await until(()=>host.inbox.find(m=>m.t==='queue'&&m.people.length),'fila');
 assert.equal(queue.people[0].pin,pending.pin);
 host.ws.send(JSON.stringify({t:'admit',id:queue.people[0].id}));
 await until(()=>g.inbox.find(m=>m.t==='welcome'),'entrada');
 g.ws.send(JSON.stringify({t:'chat',text:'oi pela ponte'}));
 await until(()=>host.inbox.find(m=>m.t==='chat'&&m.text==='oi pela ponte'),'chat');
 console.log('OK • rede local pelo núcleo: pin errado recusado, pedido, aprovação e chat');

 let pulse=false;try{execFileSync('/usr/bin/pactl',['info'],{stdio:'ignore'});pulse=true}catch{}
 if(pulse&&n.ready.processAudio){
  const tone=spawn('/usr/bin/pacat',['--playback','--format=float32le','--rate=48000','--channels=2','--client-name=TomDeTeste'],{stdio:['pipe','ignore','ignore']});
  children.push(tone);
  const block=Buffer.alloc(48000*8/10);for(let i=0;i<4800;i++){const v=Math.sin(i*2*Math.PI*440/48000)*.4;block.writeFloatLE(v,i*8);block.writeFloatLE(v,i*8+4)}
  const feed=setInterval(()=>tone.stdin.write(block),100);
  let apps=[];for(let i=0;i<40&&!apps.some(x=>/TomDeTeste/.test(x.label));i++){apps=await n.call('sessions');await delay(100)}
  const app=apps.find(x=>/TomDeTeste/.test(x.label));assert.ok(app,'fonte de áudio listada '+JSON.stringify(apps)+' '+tone.exitCode);
  await assert.rejects(n.call('audio',{ids:[app.id+999],mode:'mix'}),/fechado/);
  await assert.rejects(n.call('audio',{ids:[app.id,app.id],mode:'mix'}),/dezesseis/);
  const group=await n.call('audio',{ids:[app.id],mode:'mix'});
  assert.ok(Number.isInteger(group)&&group>0,'grupo '+group);
  const frames=()=>n.inbox.filter(m=>m instanceof ArrayBuffer);
  await until(()=>frames().length>=20,'quadros de áudio');
  const f=frames().at(-1);
  assert.equal(new Int32Array(f,0,1)[0],app.id);
  assert.equal(new DataView(f).getUint32(4,true),group);
  // Swapping the shared window: a second mix runs, the first one stops.
  const next=await n.call('audio',{ids:[app.id],mode:'mix'});
  assert.notEqual(next,group);
  await assert.rejects(n.call('audio',{ids:[app.id],mode:'mix'}),/troca/);
  await n.call('stopMix',{group});await delay(300);
  const mark=frames().length;await until(()=>frames().length>=mark+10,'quadros do novo grupo');
  assert.ok(frames().slice(mark+2).every(x=>new DataView(x).getUint32(4,true)===next),'só o novo grupo');
  const samples=new Float32Array(f,8);let peak=0;for(const v of samples)peak=Math.max(peak,Math.abs(v));
  assert.ok(peak>.1,'amostras com som '+peak);
  await n.call('stop');await delay(300);const count=frames().length;await delay(500);
  assert.ok(frames().length-count<=2,'captura parada');
  clearInterval(feed);tone.kill();
  console.log('OK • áudio de um aplicativo capturado em Rust e entregue em quadros binários, pico '+peak.toFixed(2));
 }else console.log('AVISO • PulseAudio indisponível, captura de aplicativos não testada');
 host.ws.send(JSON.stringify({t:'leave'}));
 await until(()=>a.child.exitCode!==null,'saída do núcleo',6000);
 console.log('OK • sala encerrada e núcleo finalizado');
 for(const c of children)c.kill();rmSync(home,{recursive:true,force:true});process.exit(0);
}catch(e){console.error(e);for(const c of children)c.kill();rmSync(home,{recursive:true,force:true});process.exit(1)}
