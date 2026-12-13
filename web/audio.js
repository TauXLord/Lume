import {prefs,person} from './settings.js';
export function stop(stream){stream?.getTracks().forEach(t=>t.stop())}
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
 const dsp=window.lume?.media?.make();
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
export async function mix(ids,mode,lost){
 const ctx=new AudioContext({sampleRate:48000,latencyHint:'interactive'});
 const group=crypto.randomUUID();let dest;
 function close(){window.lume.pcm(group,null);window.lume.stopMix(group).catch(()=>{});if(dest)stop(dest.stream);ctx.close().catch(()=>{})}
 try{
 await ctx.audioWorklet.addModule('/pcm.js');await ctx.resume();
 dest=ctx.createMediaStreamDestination();
 const nodes=new Map();
 for(const id of ids){
 const node=new AudioWorkletNode(ctx,'lume-pcm',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2]});
 node.connect(dest);nodes.set(id,node);
 }
 window.lume.pcm(group,(id,buf)=>{
 if(!buf){lost();return}
 const bytes=new Uint8Array(buf);
 nodes.get(id)?.port.postMessage(new Float32Array(bytes.buffer),[bytes.buffer]);
 });
 await window.lume.audio(ids,mode,group);
 return {track:dest.stream.getAudioTracks()[0],close};
 }catch(err){close();throw err}
}
