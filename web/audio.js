import {prefs,person} from './settings.js';
export function stop(stream){stream?.lumeRelease?.();stream?.getTracks().forEach(t=>t.stop())}
export function volume(user,kind,silent){
 const p=person(user),voice=kind==='voice';
 if(silent||(voice?p.muteVoice:p.muteStream))return 0;
 return Math.max(0,Math.min(1,(voice?prefs.calls:prefs.streams)*p[kind]/10000));
}
export async function devices(){
 const items=await navigator.mediaDevices.enumerateDevices();
 return {inputs:items.filter(d=>d.kind==='audioinput'),outputs:items.filter(d=>d.kind==='audiooutput')};
}
export async function microphone(ended,speaking,signal){
 signal?.throwIfAborted();
 const audio={echoCancellation:prefs.echo,noiseSuppression:prefs.noise,autoGainControl:prefs.autoGain,channelCount:1};
 if(prefs.input)audio.deviceId={exact:prefs.input};
 const stream=await navigator.mediaDevices.getUserMedia({video:false,audio});
 let ctx,dest,timer,stopped=false;
 function close(){
  if(stopped)return;
  stopped=true;signal?.removeEventListener('abort',close);
  clearInterval(timer);stop(stream);stop(dest?.stream);ctx?.close().catch(()=>{});speaking(false);
 }
 signal?.addEventListener('abort',close,{once:true});
 try{
 signal?.throwIfAborted();
 ctx=new AudioContext({latencyHint:'interactive'});await ctx.resume();signal?.throwIfAborted();
 const src=ctx.createMediaStreamSource(stream),gain=ctx.createGain(),meter=ctx.createAnalyser();dest=ctx.createMediaStreamDestination();
 meter.fftSize=512;src.connect(meter);src.connect(gain).connect(dest);
 const dsp=globalThis.lumeMedia?.make();
 const samples=dsp?new Float32Array(dsp.memory.buffer,dsp.samples(),512):new Float32Array(meter.fftSize);
 let hold=0,on=false;
 function tick(){
  meter.getFloatTimeDomainData(samples);
  if(dsp) hold=dsp.voice(prefs.gate,hold);
  else{
   let energy=0;for(const f of samples)energy+=f*f;
   const db=20*Math.log10(Math.max(.000001,Math.sqrt(energy/samples.length)));
   hold=db>(prefs.gate>0?-68+.52*prefs.gate:-48)?4:Math.max(0,hold-1);
  }
  const next=hold>0;
  gain.gain.setTargetAtTime((prefs.gate===0||next)?prefs.gain/100:0,ctx.currentTime,.018);
  if(next!==on){on=next;speaking(next)}
 }
 gain.gain.value=0;tick();timer=setInterval(tick,60);
 stream.getAudioTracks()[0].onended=ended;
 return {track:dest.stream.getAudioTracks()[0],close};
 }catch(err){close();throw err}
}
export async function mix(ids,mode,lost,window){
 const ctx=new AudioContext({sampleRate:48000,latencyHint:'interactive'});
 const group=crypto.randomUUID();let dest,closed=false;
 function close(){if(closed)return;closed=true;globalThis.lume.pcm(group,null);globalThis.lume.stopMix(group).catch(()=>{});if(dest)stop(dest.stream);ctx.close().catch(()=>{})}
 try{
 await ctx.audioWorklet.addModule('/pcm.js');await ctx.resume();
 dest=ctx.createMediaStreamDestination();
 const nodes=new Map();
 const add=id=>{
 const node=new AudioWorkletNode(ctx,'lume-pcm',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2]});
 node.connect(dest);nodes.set(id,node);return node;
 };
 for(const id of ids)add(id);
 // A window's sound comes from one process the core finds; its id is not known here.
 const single=mode==='window';
 globalThis.lume.pcm(group,(id,buf)=>{
 const node=nodes.get(id)||(single&&nodes.size===1?nodes.values().next().value:null);
 if(!node||closed)return;
 if(!buf){
  node.disconnect();
  nodes.delete(single?ids[0]:id);
  if(!nodes.size)close();
  lost(nodes.size);
  return;
 }
 node.port.postMessage(new Float32Array(buf,8),[buf]);
 });
 await globalThis.lume.audio(ids,mode,group,window);
 return {track:dest.stream.getAudioTracks()[0],close};
 }catch(err){close();throw err}
}
