import {target,adapt,snapshot,starved} from './adaptive.js';
import {prefs} from './settings.js';
import {volume} from './audio.js';
// Hardware encoders are common for H.264 (Windows, macOS, Android). Put it
// first so 1080p60 and above do not depend on a software encoder.
function preferHardware(pc){
 const caps=globalThis.RTCRtpReceiver?.getCapabilities?.('video');if(!caps)return;
 const h264=caps.codecs.filter(c=>/\/h264$/i.test(c.mimeType));if(!h264.length)return;
 const order=[...h264,...caps.codecs.filter(c=>!h264.includes(c))];
 for(const t of pc.getTransceivers())if(t.receiver.track.kind==='video'&&t.setCodecPreferences)try{t.setCodecPreferences(order)}catch{}
}
export class Mesh {
 constructor(id,ice,send,redraw,warn,blocked){
  Object.assign(this,{id,ice,send,redraw,warn,blocked});
  this.peers=new Map();this.inbound=new Map();this.outbound=new Map();this.users=[];this.tracks=[null,null,null,null];
  this.silent=false;this.attempts=new Map();this.addr=id=>this.users.find(u=>u.id===id)?.uid||this.users.find(u=>u.id===id)?.user||'id-'+id;
 }
 connect(id){
  this.drop(id);
  const pc=new RTCPeerConnection({iceServers:this.ice,bundlePolicy:'max-bundle'});
  const p={id,pc,queue:[],serial:Promise.resolve(),video:new MediaStream(),camera:new MediaStream(),status:'connecting',ratio:1,rev:this.users.find(x=>x.id===id)?.rev};
  this.peers.set(id,p);
  const alive=()=>this.peers.get(id)===p;p.alive=alive;
  p.signal=data=>{if(alive())this.send({t:'signal',to:id,data})};
  const audio=()=>{
   const node=document.createElement('audio');node.autoplay=true;node.muted=true;document.body.append(node);return node;
  };
  p.audio=audio();p.sound=audio();
  pc.onicecandidate=({candidate})=>{if(candidate)p.signal({candidate:candidate.toJSON()})};
  pc.onconnectionstatechange=()=>{
   if(!alive())return;
   p.status=pc.connectionState;
   if(p.status==='connected'){clearTimeout(p.timer);clearTimeout(p.retry);p.retry=null;this.attempts.delete(id)}
   if(p.status==='failed'||p.status==='disconnected')this.recover(p);
   this.redraw();
  };
  pc.oniceconnectionstatechange=()=>{if(pc.iceConnectionState==='failed')this.recover(p)};
  pc.ontrack=({track,transceiver})=>{
   if(!alive())return;
   const slot=pc.getTransceivers().indexOf(transceiver);
   if(slot===3){p.camera.addTrack(track);track.onunmute=()=>{if(alive())this.redraw()}}
   if(slot===0){p.video.addTrack(track);track.onunmute=()=>{if(alive())this.redraw()}}
   if(slot===1||slot===2){
    const node=slot===1?p.audio:p.sound;
    node.srcObject=new MediaStream([track]);this.mix(p);
   }
   this.redraw();
  };
  if(this.id<id){
   for(const kind of ['video','audio','audio','video'])pc.addTransceiver(kind,{direction:'sendrecv'});
   preferHardware(pc);
   this.run(p,async()=>{
    await pc.setLocalDescription(await pc.createOffer());
    p.signal({description:pc.localDescription.toJSON()});
   });
  }
  p.timer=setTimeout(()=>{if(alive()&&pc.connectionState!=='connected')this.recover(p)},16000);
  return p;
 }
 recover(p){
  if(!p.alive()||p.retry)return;
  p.status='failed';this.redraw();
  const n=this.attempts.get(p.id)||0;
  const ms=Math.min(30000,2500*2**Math.min(n,4))+(this.id>p.id?3200:0);
  p.retry=setTimeout(()=>{
   if(!p.alive())return;
   this.attempts.set(p.id,n+1);p.retry=null;this.send({t:'retry',to:p.id});this.recover(p);
  },ms);
 }
 run(p,fn){p.serial=p.serial.then(()=>p.alive()?fn():null).catch(()=>this.recover(p))}
 receive(id,data){
  const p=this.peers.get(id);if(!p)return;
  const {pc}=p;
  this.run(p,async()=>{
   if(data.description){
    if(pc.remoteDescription||data.description.type!==(id<this.id?'offer':'answer'))return;
    await pc.setRemoteDescription(data.description);
    const tr=pc.getTransceivers();
    if(!['video,audio,audio','video,audio,audio,video'].includes(tr.map(x=>x.receiver.track.kind).join()))throw Error('Mídia incompatível');
    if(id<this.id){
     tr.forEach(t=>t.direction='sendrecv');preferHardware(pc);
     await pc.setLocalDescription(await pc.createAnswer());
     p.signal({description:pc.localDescription.toJSON()});
    }
    for(const c of p.queue)await pc.addIceCandidate(c);
    p.queue=[];await this.apply(p);
   }else if(data.candidate){
    if(pc.remoteDescription)await pc.addIceCandidate(data.candidate);
    else if(p.queue.length<64)p.queue.push(data.candidate);
   }
  });
 }
 async apply(p){
  if(!p.alive()||p.pc.signalingState!=='stable'||!p.pc.remoteDescription)return;
  const tr=p.pc.getTransceivers(),level=this.outbound.get(p.id)||0;
  for(let i=0;i<tr.length;i++){
   const sender=tr[i]?.sender;if(!p.alive()||!sender)return;
   const track=(i===1||i===3||level)?this.tracks[i]||null:null;
   if(sender.track!==track){await sender.replaceTrack(track);if(i===0)p.last=''}
   if(i===0&&track){
    const goal=target(prefs,level,p.ratio),params=sender.getParameters();
    if(!params.encodings?.length)continue;
    const size=track.getSettings?.()||{};
    const h=Math.min(size.height||Infinity,size.width||Infinity);
    const shortSide=Number.isFinite(h)?h:(prefs.height||0);
    const enc={maxBitrate:goal.rate,maxFramerate:goal.fps,scaleResolutionDownBy:Math.max(1,shortSide/goal.height)};
    // Screen content defaults to keeping the resolution, which drops a game to a
    // few frames per second when the upload or the encoder is short.
    const degradation=goal.fps>=24?'maintain-framerate':'balanced';
    const priority=level>1?'high':'low';
    const key=JSON.stringify(enc)+degradation+priority;if(p.last===key)continue;
    Object.assign(params.encodings[0],enc,{priority});params.degradationPreference=degradation;
    try{
     try{await sender.setParameters(params)}
     catch{const again=sender.getParameters();Object.assign(again.encodings[0],enc);again.degradationPreference=degradation;
      try{await sender.setParameters(again)}catch{const fallback=sender.getParameters();Object.assign(fallback.encodings[0],enc);await sender.setParameters(fallback)}}
     p.last=key}
    catch{
     if(level===1){await sender.replaceTrack(null);this.warn('Prévia indisponível para este par. Use o destaque.')}
     else if(!p.alerted){p.alerted=true;this.warn('O mecanismo WebRTC está controlando a qualidade.')}
    }
   }
  }
 }
 schedule(p){
  if(p.scheduled)return;
  p.scheduled=true;this.run(p,async()=>{p.scheduled=false;await this.apply(p)});
 }
 async switchScreen(next){
  const old=[this.tracks[0],this.tracks[2]];
  const replace=async pair=>{
   this.tracks[0]=pair[0];this.tracks[2]=pair[1];
   const tasks=[...this.peers.values()].filter(p=>this.outbound.has(p.id)).map(p=>{
    const job=p.serial.then(()=>this.apply(p));
    p.serial=job.catch(()=>{});return job;
   });
   const results=await Promise.allSettled(tasks);
   if(results.some(r=>r.status==='rejected'))throw Error('Não foi possível substituir a trilha.');
  };
  try{await replace([next.track,next.audio]);if(next.track.readyState!=='live')throw Error('Fonte encerrada.')}
  catch(e){await replace(old);throw e}
 }
 update(tracks){this.tracks=tracks;for(const p of this.peers.values())this.schedule(p)}
 mix(p){
  const u=this.users.find(u=>u.id===p.id);
  for(const [node,kind,enabled] of [[p.audio,'voice',u?.mic],[p.sound,'stream',u?.screen&&this.inbound.get(p.id)]]){
   const value=enabled?volume(this.addr(p.id),kind,this.silent):0;
   node.volume=value;node.muted=value===0;
   if(node.setSinkId&&node.sinkId!==prefs.output&&p.output!==prefs.output){
    node.setSinkId(prefs.output).catch(()=>this.warn('Saída indisponível. Confira o dispositivo de áudio.'));
   }
   if(value&&node.srcObject&&node.paused)node.play().catch(this.blocked);
  }
  p.output=prefs.output;
 }
 mixAll(){for(const p of this.peers.values())this.mix(p)}
 sync(users=this.users){
  this.users=users;
  if(this.chatOnly)return;
  const self=users.find(u=>u.id===this.id);
  for(const [id,p] of this.peers){
   const remote=users.find(x=>x.id===id);
   if(!remote?.active||remote.rev!==p.rev){this.drop(id);this.inbound.delete(id);this.outbound.delete(id)}
  }
  for(const u of users){
   if(u.id===this.id||!u.active)continue;
   if(!u.screen)this.inbound.delete(u.id);
   if(!self?.screen)this.outbound.delete(u.id);
   const wanted=(this.id<4&&u.id<4)||u.camera||self?.camera||u.mic||self?.mic||this.outbound.get(u.id)||this.inbound.get(u.id);
   if(!wanted){this.drop(u.id);continue}
   const p=this.peers.get(u.id)||this.connect(u.id);
   this.mix(p);this.schedule(p);
  }
 }
 async sample(){
  await Promise.all([...this.peers.values()].map(async p=>{
   if(p.status!=='connected'||p.busy)return;
   p.busy=true;
   try{
    const stats=await p.pc.getStats();if(!p.alive())return;
    p.stats=snapshot(stats,p.stats);
    if(this.outbound.get(p.id)&&this.tracks[0]){
     p.ratio=adapt(p.ratio,p.stats.loss,p.stats.rtt||0,p.stats.reason);this.schedule(p);
     const fps=Number(prefs.fps)||30;
     p.hungry=starved(p.stats,fps)&&this.outbound.get(p.id)>1?(p.hungry||0)+1:0;
     if(p.hungry===3&&this.tracks[0]!==this.warnedTrack){
      this.warnedTrack=this.tracks[0];
      this.warn('A captura está recebendo só '+Math.round(p.stats.sourceFps)+' de '+fps+' FPS. Verifique a fonte ou reduza o FPS do jogo para testar.');
     }
    }
   }catch{}finally{p.busy=false}
  }));
 }
 async activity(){
  for(const p of this.peers.values()){
   if(!p.alive()||p.voiceBusy||!this.users.find(u=>u.id===p.id)?.mic||p.status!=='connected'){p.talking=false;continue}
   const receiver=p.pc.getTransceivers()[1]?.receiver;
   if(!receiver)continue;
   p.voiceBusy=true;
   receiver.getStats().then(stats=>{
    let speaking=false;for(const s of stats.values())if(s.type==='inbound-rtp'&&s.audioLevel>.009)speaking=true;
    p.talking=speaking;
   }).catch(()=>{}).finally(()=>p.voiceBusy=false);
  }
 }
 drop(id){
  const p=this.peers.get(id);if(!p)return;
  this.peers.delete(id);clearTimeout(p.timer);clearTimeout(p.retry);
  p.pc.close();for(const node of [p.audio,p.sound]){node.pause();node.srcObject=null;node.remove()}
  [...p.video.getTracks(),...p.camera.getTracks()].forEach(t=>t.stop());
 }
 close(){for(const id of this.peers.keys())this.drop(id);this.inbound.clear();this.outbound.clear()}
}
