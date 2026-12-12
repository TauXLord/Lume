import {prefs} from './settings.js';
import {mix,stop} from './audio.js';
export async function sizing(video){
 const h=prefs.height;
 await video.applyConstraints({width:{max:Math.round(h*16/9)},height:{max:h},frameRate:{max:prefs.fps,ideal:prefs.fps}});
}
export async function capture({index,mode,ids,device,surface},ended,warn,signal,changed){
 let screen,extra,processing,cancelled=false;
 const close=()=>{
  if(cancelled)return;
  cancelled=true;signal?.removeEventListener('abort',close);
  stop(screen);stop(extra);processing?.close();window.lume?.stop().catch(()=>{});
 };
 const check=(stream,processor)=>{
  if(!cancelled&&!signal?.aborted)return;
  stop(stream);processor?.close();throw new DOMException('Sessão encerrada.','AbortError');
 };
 signal?.addEventListener('abort',close,{once:true});
 const lost=()=>{if(!cancelled){close();ended()}};
 try{
 check();
 const wants=mode==='system'||mode==='tab'||mode==='window';
 if(window.lume && !await window.lume.arm(index,mode,ids))throw Error('Escolha uma fonte disponível.');
 check();
 const video=window.lume?true:{displaySurface:surface};
 screen=await navigator.mediaDevices.getDisplayMedia({video,audio:wants,systemAudio:mode==='system'?'include':'exclude',windowAudio:mode==='window'?'window':'exclude',selfBrowserSurface:'exclude',surfaceSwitching:'exclude'});
 check(screen);
 const track=screen.getVideoTracks()[0];track.onended=lost;
 const actual=track.getSettings().displaySurface;
 if((mode==='tab'&&actual!=='browser')||(mode==='window'&&actual!=='window')){
 throw Error('A superfície escolhida não corresponde ao áudio solicitado.');
 }
 try{await sizing(track)}catch{warn('O sistema não aceitou todos os limites de captura.')}
 check();
 let audio=null;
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
   processing=await mix(ids,mode,()=>{warn('O fluxo de áudio foi interrompido.');lost()});
   check(null,processing);audio=processing.track;
  }
 }
 if(audio)audio.onended=()=>{changed?.();warn('O áudio compartilhado foi interrompido.')};
 if(cancelled||track.readyState==='ended')throw Error('A fonte foi encerrada.');
 return {stream:new MediaStream([track]),track,audio,close};
 }catch(e){close();throw e}
}
