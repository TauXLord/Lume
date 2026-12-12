// Run only under null-audio.sh on an isolated server, never read a user's sound.
const {spawn,execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const streams=require('../desktop/streams.cjs');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
assert.equal(execFileSync('/usr/bin/pactl',['get-default-sink']).toString().trim(),'qa');
assert.match(process.env.PULSE_SERVER,/^tcp:127\.0\.0\.1:\d+$/);
function tone(f){
 const child=spawn('/usr/bin/pacat',['--raw','--playback','--device=qa','--client-name=Teste'+f,'--format=float32le','--rate=48000','--channels=2','--latency-msec=60'],{stdio:['pipe','ignore','inherit']});
 const b=Buffer.alloc(4800*8);
 for(let i=0;i<4800;i++){
  const v=.15*Math.sin(2*Math.PI*f*i/48000);b.writeFloatLE(v,8*i);b.writeFloatLE(v,8*i+4);
 }
 child.stdin.on('error',()=>{});
 function write(){while(child.stdin.writable&&child.stdin.write(b)){}}
 child.stdin.on('drain',write);write();
 return child;
}
async function run(){
 const senders=[tone(440),tone(880)],stop=[];
 try{
  await delay(650);
  const sessions=await streams.sessions();
  const one=sessions.find(x=>x.label.startsWith('Teste440'));
  assert.ok(one,JSON.stringify(sessions));
  const buffers=[[],[]];
  const src=[await streams.monitor(),one];
  assert.equal(src[0].monitor,'qa.monitor');
  src.forEach((item,i)=>stop.push(streams.open('',item,false,(_,buf)=>buffers[i].push(buf),()=>{})));
  await delay(2700);
  for(const [index,list] of buffers.entries()){
   const data=Buffer.concat(list),n=48000;
   assert.ok(data.length>=8*n,'audio length '+data.length);
   function power(f){
    let x=0,y=0;
    for(let j=0;j<n;j++){
     const v=data.readFloatLE(data.length-8*n+j*8),phase=2*Math.PI*f*j/48000;
     x+=v*Math.cos(phase);y+=v*Math.sin(phase);
    }
    return Math.hypot(x,y)*2/n;
   }
   const a=power(440),b=power(880);
   console.log(index?'Single':'System','samples',data.length/8,'440/880 Hz amplitude',a.toFixed(4),b.toFixed(4));
   assert.ok(a>.035);assert.ok(index?b<.004:b>.035);
  }
  console.log('PASS Linux PCM capture and stream isolation');
 }finally{for(const close of stop)close();for(const p of senders)p.kill()}
}
run().catch(e=>{console.error(e.message);process.exitCode=1});
