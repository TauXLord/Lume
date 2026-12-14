import {prefs} from './settings.js';
import {mix,stop} from './audio.js';
export async function sizing(video){
 const h=prefs.height,fps=Number(prefs.fps)||30;
 // Games and videos: under load the encoder lowers the resolution, not the frame rate.
 try{video.contentHint=fps>=24?'motion':'detail'}catch{}
 await video.applyConstraints({...(h?{height:{max:h}}:{}),frameRate:{max:fps,ideal:fps}});
}
export async function capture({mode,ids,device,surface,format},ended,warn,signal,changed){
 let screen,extra,processing,cancelled=false;
 const close=()=>{
  if(cancelled)return;
  cancelled=true;signal?.removeEventListener('abort',close);
  stop(screen);stop(extra);processing?.close();
 };
 const check=(stream,processor)=>{
  if(!cancelled&&!signal?.aborted)return;
  stop(stream);processor?.close();throw new DOMException('Sessão encerrada.','AbortError');
 };
 signal?.addEventListener('abort',close,{once:true});
 const lost=()=>{if(!cancelled){close();ended()}};
 try{
 check();
 const wants=mode==='playback'||mode==='system'||mode==='tab'||mode==='window';
 const mobile=globalThis.window?.mobileLume?.screen;
 if(mobile)screen=await mobile({height:prefs.height,fps:prefs.fps,audio:mode==='playback',format,signal,warn});
 else screen=await navigator.mediaDevices.getDisplayMedia({video:{displaySurface:surface,frameRate:{ideal:Number(prefs.fps)||30}},audio:wants,systemAudio:mode==='system'?'include':'exclude',windowAudio:mode==='window'?'window':'exclude',selfBrowserSurface:'exclude',surfaceSwitching:'exclude'});
 check(screen);
 const track=screen.getVideoTracks()[0];track.onended=lost;
 const actual=track.getSettings().displaySurface;
 if((mode==='tab'&&actual!=='browser')||(mode==='window'&&actual!=='window')){
 throw Error('A superfície escolhida não corresponde ao áudio solicitado.');
 }
 if(mobile){try{track.contentHint=Number(prefs.fps)>=24?'motion':'detail'}catch{}}
 else try{await sizing(track)}catch{warn('O sistema não aceitou todos os limites de captura.')}
 check();
 let audio=null;
 const audioLost=remaining=>{
  if(cancelled)return;
  warn(remaining?'Uma fonte de áudio parou. As outras continuam.':'O áudio parou. A tela continua sem som.');
  changed?.();
 };
 if(wants){
  audio=screen.getAudioTracks().find(t=>t.readyState==='live')||null;
  if(!audio)warn('O sistema não forneceu áudio. A tela está sem som.');
 }else{
  screen.getAudioTracks().forEach(t=>t.stop());
  if(mode==='device'){
   if(!device)throw Error('Escolha a entrada de áudio do aplicativo.');
   extra=await navigator.mediaDevices.getUserMedia({audio:{deviceId:{exact:device},noiseSuppression:false,echoCancellation:false,autoGainControl:false},video:false});
   check(extra);audio=extra.getAudioTracks()[0];
  }
  if(mode==='mix'||mode==='exclude'){
   processing=await mix(ids,mode,audioLost);
   check(null,processing);audio=processing.track;
  }
  if(mode==='app'){
   // The sound of the program that owns the chosen window, found by the core.
   if(actual==='monitor')throw Error('Para enviar o som de um programa, escolha uma janela, não a tela inteira. Para a tela inteira use "Todo o som do computador".');
   processing=await mix([0],'window',audioLost,track.label);
   check(null,processing);audio=processing.track;
  }
 }
 if(processing&&audio?.readyState!=='live')throw Error('A fonte de áudio foi encerrada.');
 if(audio)audio.onended=()=>{changed?.();warn('O áudio compartilhado foi interrompido.')};
 if(cancelled||track.readyState==='ended')throw Error('A fonte foi encerrada.');
 return {stream:new MediaStream([track]),track,audio,close};
 }catch(e){close();throw e}
}
