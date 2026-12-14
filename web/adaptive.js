export function target(p,level,ratio=1){
 const low=level===1;
 const height=Number(p.height)||Infinity,fps=Number(p.fps);
 const base={480:1050000,720:2400000,1080:5000000,1440:10000000,2160:22000000}[height]||24000000;
 const rate=p.bitrate>0?Math.min(100,p.bitrate)*1e6:base*(fps>=120?2.4:fps>=60?1.6:1)*({eco:.70,balance:1,high:1.22}[p.performance]||1);
 const cap=low?Math.min(rate,520000):rate;
 return {height:low?Math.min(360,height):height,fps:low?15:fps,rate:Math.max(160000,Math.round(cap*ratio))};
}
export function adapt(ratio,loss,rtt,reason){
 const media=globalThis.lumeMedia;
 if(media)return media.adapt(ratio,loss,rtt,reason==='cpu'?1:reason==='bandwidth'?2:0);
 if(loss>.07||rtt>450||reason==='cpu')return Math.max(.24,ratio*.70);
 if(loss>.025||rtt>240||reason==='bandwidth')return Math.max(.30,ratio*.88);
 return Math.min(1,ratio+.045);
}
export function snapshot(stats,prev={}){
 const v={at:Date.now(),sent:0,received:0,frames:0,loss:0,level:0,packets:0,lost:0};
 for(const r of stats.values()){
  if(r.type==='candidate-pair'&&r.state==='succeeded'&&r.nominated && Number.isFinite(r.currentRoundTripTime))v.rtt=Math.round(1000*r.currentRoundTripTime);
  if(r.type==='remote-inbound-rtp'&&r.kind==='video'){
   v.loss=Math.max(v.loss,r.fractionLost||0);v.rtt??=Number.isFinite(r.roundTripTime)?Math.round(1000*r.roundTripTime):undefined;
  }
  if(r.type==='outbound-rtp'&&r.kind==='video'){v.sent+=r.bytesSent||0;if(r.mid==="3")continue;v.reason=r.qualityLimitationReason;v.sourceFps=stats.get(r.mediaSourceId)?.framesPerSecond;v.encoder=r.encoderImplementation;v.outFps=r.framesPerSecond;v.outWidth=r.frameWidth;v.outHeight=r.frameHeight}
  if(r.type==='inbound-rtp'&&r.kind==='video'){
   v.received+=r.bytesReceived||0;if(r.mid==="3")continue;v.frames+=r.framesDecoded||0;v.width=r.frameWidth;v.height=r.frameHeight;v.fps=r.framesPerSecond;v.decoder=r.decoderImplementation;
   v.lost=r.packetsLost||0;v.packets=r.packetsReceived||0;
  }
 }
 const dt=(v.at-prev.at)/1000;
 if(dt>0){v.kbps=Math.round(Math.max(0,v.received-prev.received)*.008/dt);v.up=Math.round(Math.max(0,v.sent-prev.sent)*.008/dt);v.fps??=Math.max(0,Math.round((v.frames-prev.frames)/dt));
 const lost=Math.max(0,v.lost-prev.lost);v.inLoss=lost/Math.max(1,v.packets-prev.packets+lost)}
 return v;
}
export function quality(v){
 if(!v||v.rtt==null)return 'Medindo';
 const l=Math.max(v.loss||0,v.inLoss||0);
 return l>.07||v.rtt>400?'Ruim':l>.025||v.rtt>200?'Regular':'Boa';
}
// Frames that reach the encoder from the screen capture. Far below the chosen
// rate while the encoder is not the limit means the capture itself starves,
// usually because a game takes the whole graphics card.
export function starved(v,fps){
 return fps>=24&&v?.sourceFps!=null&&v.sourceFps<fps*.5&&v.reason!=='cpu'&&v.reason!=='bandwidth';
}
