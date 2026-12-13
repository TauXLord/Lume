// Isolate the detector. The analyser writes to the same buffer in both cases.
import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
const {instance:{exports:dsp}} = await WebAssembly.instantiate(readFileSync(process.argv[2]));
const samples = new Float32Array(dsp.memory.buffer, dsp.samples(),512);
for(let i=0;i<512;i++) samples[i]=.04*Math.sin(i/5);
function original(gate,hold) {
  let energy=0;
  for(const f of samples) energy+=f*f;
  const db=20*Math.log10(Math.max(.000001,Math.sqrt(energy/samples.length)));
  return db>(gate>0?-68+.52*gate:-48)?4:Math.max(0,hold-1);
}
const times = { JS:[], Rust_WASM:[] };
const n=10000;
for(let trial=-4;trial<31;trial++){
  const order=Object.entries({JS:original,Rust_WASM:dsp.voice});
  if(trial%2)order.reverse();
  const sums=[];
  for(const [k,fn] of order){
    let hold=0,sum=0;
    const start=performance.now();
    for(let i=0;i<n;i++){
      samples[0]=(i%8)/100;
      hold=fn(i%101,hold);
      sum+=hold;
    }
    const ns=(performance.now()-start)*1e6/n;
    if(trial>=0)times[k].push(ns);
    sums.push(sum);
  }
  assert.equal(sums[0],sums[1]);
}
console.log(process.version,process.arch,'ns por janela de 512 amostras');
for(const [k,t] of Object.entries(times)){
  t.sort((a,b)=>a-b);
  console.log(k,'mediana',Math.round(t[15]),'p95',Math.round(t[29]));
}
