'use strict';
const {execFile,spawn}=require('node:child_process');
const run=require('node:util').promisify(execFile);
const read=async(file,...args)=>JSON.parse((await run(file,args,{timeout:4500,windowsHide:true,maxBuffer:1500000})).stdout);
const {platform}=process;
async function sessions(exe){
 if(platform==='win32'||platform==='darwin'){
  const list=await read(exe,'--sessions');
  return list.filter(x=>x.id>0 && x.id!==process.pid && !/^(lume|electron)(\b|\.exe)|lume\.exe|electron\.exe/i.test(x.label));
 }
 if(platform!=='linux')return [];
 const [sinks,inputs]=await Promise.all(['sinks','sink-inputs'].map(kind=>read('/usr/bin/pactl','--format=json','list',kind)));
 return inputs.map(x=>{
  const props=x.properties||{},sink=sinks.find(s=>s.index===x.sink);
  const app=props['application.name']||props['application.process.binary']||'Áudio';
  if(!sink || /lume|electron/i.test(app))return null;
  return {id:x.index,label:app+' • fluxo '+x.index,monitor:sink.name+'.monitor'};
 }).filter(Boolean);
}
async function monitor(){
 const name=(await run('/usr/bin/pactl',['get-default-sink'],{timeout:3500})).stdout.trim();
 const sinks=await read('/usr/bin/pactl','--format=json','list','sinks');
 if(!sinks.some(x=>x.name===name))throw Error('Saída padrão indisponível.');
 return {id:-2,monitor:name+'.monitor'};
}
function open(exe,item,excluded,output,ended){
 const child=(platform==='win32'||platform==='darwin')?spawn(exe,[excluded?'--exclude':'--include',String(item.id)],{windowsHide:true,stdio:['ignore','pipe','ignore']}):
 spawn('/usr/bin/parec',[...(item.id===-2?[]:['--monitor-stream='+item.id]),'--device='+item.monitor,'--format=float32le','--rate=48000','--channels=2','--latency-msec=25','--raw'],{stdio:['ignore','pipe','ignore']});
 let tail=Buffer.alloc(0),stopped=false;
 child.stdout.on('data',buf=>{
  const data=tail.length?Buffer.concat([tail,buf]):buf;
  const end=data.length-data.length%8;
  tail=data.subarray(end);
  if(end&&!stopped)output(item.id,data.subarray(0,end));
 });
 function close(){if(!stopped){stopped=true;ended(item.id)}}
 child.once('error',close);child.once('exit',close);
 return ()=>{stopped=true;child.kill()};
}
module.exports={sessions,open,monitor};
