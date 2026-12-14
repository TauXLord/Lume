import {prefs,save} from './settings.js';
import {$,txt,show,panel} from './view.js';

export const refreshMs=120000;
const urlPattern=/^https:\/\/[a-z0-9-]+\.trycloudflare\.com\/#i=(?:[a-zA-Z0-9-]{1,20}\.)?[a-zA-Z0-9_-]{16}$/;
export function activity(state,options) {
  const {connected,clientId,screen,camera,watching,participants,host,locked,invite,frame,start}=state;
  if(!connected||!options.discord||options.private||!clientId)return null;
  const allow=host&&!locked&&urlPattern.test(invite);
  const mode=screen?'screen':camera?'camera':watching?'watch':'call';
  return {
    clientId,mode,start,
    participants:options.discordCount?participants:null,
    invite:allow&&options.shareInvite===invite?invite:null,
    preview:allow&&screen&&options.publicFrame&&options.previewMode!=='off'&&
      frame?.startsWith(invite.split('/#')[0]+'/preview/')?frame:null,
  };
}

// Downsample before blurring. Only the finished JPEG can leave this device.
export function thumbnail(source,w,h,blur){
  if(!w||!h)return '';
  for(const side of [384,288,192]){
    const scale=Math.min(1,side/Math.max(w,h));
    const out=document.createElement('canvas');
    out.width=Math.max(1,Math.round(w*scale));out.height=Math.max(1,Math.round(h*scale));
    const ctx=out.getContext('2d',{alpha:false});
    if(blur){
      const small=document.createElement('canvas');
      small.width=Math.max(1,Math.round(out.width/30));small.height=Math.max(1,Math.round(out.height/30));
      small.getContext('2d').drawImage(source,0,0,small.width,small.height);
      ctx.imageSmoothingEnabled=true;
      ctx.drawImage(small,0,0,out.width,out.height);
    }else ctx.drawImage(source,0,0,out.width,out.height);
    const jpeg=out.toDataURL('image/jpeg',.65);
    if(jpeg.startsWith('data:image/jpeg;base64,') && jpeg.length<=24000)return jpeg;
  }
  return '';
}
async function snapshot(track,blur){
  if(window.ImageCapture){
    try{
      const frame=await new ImageCapture(track).grabFrame();
      try{return thumbnail(frame,frame.width,frame.height,blur)}finally{frame.close()}
    }catch{/* Some engines only accept a camera for ImageCapture. */}
  }
  const video=document.createElement('video');
  video.muted=video.playsInline=true;
  video.srcObject=new MediaStream([track]);
  let timeout;
  try {
    await Promise.race([video.play(),new Promise((_,fail)=>{timeout=setTimeout(fail,4000)})]);
    return thumbnail(video,video.videoWidth,video.videoHeight,blur);
  }finally{clearTimeout(timeout);video.pause();video.srcObject=null}
}

export function sharing(read,send,redraw) {
  const images=new Map();
  let lastSent=0;
  let supported=false,frame='',last='null',started=0,previous='',generation=0,timer;
  let shareInvite='',publicFrame=false,source=null;
  const allowed=()=>supported&&['blur','show'].includes(prefs.previewMode);
  const exposed=s=>!!(publicFrame&&s.host&&!s.locked&&prefs.discord&&!prefs.private&&s.clientId&&urlPattern.test(s.invite));
  function update(){
    const s=read();
    if(shareInvite!==s.invite)shareInvite='';
    if(!s.connected||s.locked||prefs.private||!prefs.discord){
      shareInvite='';
      if(publicFrame){publicFrame=false;reset()}
    }
    const value=activity({...s,frame},{...prefs,shareInvite,publicFrame});
    if(value){
      if(previous!==value.mode)started=Math.floor(Date.now()/1000);
      value.start=started;
    }
    previous=value?.mode||'';
    const key=JSON.stringify(value);
    if(last===key || !s.api)return;
    last=key;
    s.api.discord(value).catch(()=>{last='';txt('discordStatus','Não foi possível atualizar a atividade.')});
  }
  function reset(){
    const id=++generation;
    clearTimeout(timer);
    frame='';
    const s=read();
    if(source&&s.connected&&supported)send({t:'preview',image:'',public:false});
    source=s.screen?.track;
    if(!source||!allowed())return;
    async function take(){
      if(id!==generation || source?.readyState!=='live')return;
      let image;
      try{image=await snapshot(source,prefs.previewMode==='blur')}catch{}
      if(id!==generation || source?.readyState!=='live')return;
      if(image){
        lastSent=Date.now();
        send({t:'preview',image,public:exposed(read())});
      }
      timer=setTimeout(take,image?refreshMs:12000);
    }
    timer=setTimeout(take,Math.max(900,lastSent+3500-Date.now()));
  }
  function start(){
    // Switching source never carries a public image grant to a new window.
    publicFrame=false;
    reset();
    update();
  }
  function stop(){
    publicFrame=false;frame='';source=null;generation++;clearTimeout(timer);update();
  }
  function forget(id){
    clearTimeout(images.get(id)?.timer);
    images.delete(id);
  }
  function receive(m){
    if(!supported)return;
    if(m.t==='publicFrame'){
      if(exposed(read())&&source&&allowed()&&typeof m.url==='string'){
        frame=m.url;update();
      }
      return;
    }
    forget(m.id);
    if(m.image?.length<=24000 && /^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(m.image)){
      const ttl=Math.min(150,Number(m.ttl)||150)*1000;
      images.set(m.id,{src:m.image,timer:setTimeout(()=>{forget(m.id);redraw()},ttl)});
    }
    redraw();
  }
  function roster(users){
    for(const id of images.keys())if(!users.some(u=>u.id===id&&u.active&&u.screen))forget(id);
    update();
  }
  function close(){
    for(const id of images.keys())forget(id);
    supported=false;shareInvite='';stop();
  }
  function setup(){
    const s=read();
    panel('shareSettings');
    $('previewMode').value=prefs.previewMode;
    $('previewMode').disabled=!supported;
    show('olderRoom',!supported);
    const api=s.api;
    const desktop=!!api?.discord;
    show('discordControls',desktop);
    show('noDiscord',!desktop);
    $('discord').checked=prefs.discord;
    $('discordCount').checked=prefs.discordCount;
    function refresh(){
      const now=read();
      const enabled=desktop&&prefs.discord&&!prefs.private&&!!now.clientId;
      const external=enabled&&now.host&&!now.locked&&urlPattern.test(now.invite);
      $('discordInvite').disabled=!external;
      $('discordImage').disabled=!(external&&allowed()&&now.screen);
      $('discordInvite').checked=!!shareInvite;
      $('discordImage').checked=publicFrame;
      $('discordCount').disabled=!enabled;
      txt('discordStatus',prefs.private?'O perfil privado oculta a atividade.':!now.clientId?'Integração ainda não configurada.':
        !prefs.discord?'Atividade desativada.':'Conectando ao Discord…');
      if(enabled)api.discordStatus().then(status=>{
        if(prefs.discord&&!prefs.private)txt('discordStatus',({
          active:'Atividade enviada ao Discord.',unavailable:'Abra o Discord no computador e mantenha sua conta conectada.',
          rejected:'O Discord recusou a atividade. Verifique o cadastro do Lume.',off:'Aguardando a sala.'
        })[status]||'Conectando ao Discord…');
      }).catch(()=>{});
    }
    $('previewMode').onchange=()=>{
      prefs.previewMode=$('previewMode').value;publicFrame=false;save();reset();update();refresh();
    };
    for(const key of ['discord','discordCount'])$(key).onchange=()=>{
      prefs[key]=$(key).checked;save();update();refresh();
    };
    $('discordInvite').onchange=()=>{shareInvite=$('discordInvite').checked?read().invite:'';update();refresh()};
    $('discordImage').onchange=()=>{publicFrame=$('discordImage').checked;reset();update();refresh()};
    refresh();
    const status=setInterval(()=>{if($('shareSettings').hidden||!$('dialog').open)clearInterval(status);else refresh()},2500);
    $('dialog').addEventListener('close',()=>clearInterval(status),{once:true});
  }
  $('sharing').onclick=setup;
  $('doneSharing').onclick=()=>panel('settings');
  for(const id of ['pickerPreview','androidPreview']){
    $(id).onchange=()=>{prefs.previewMode=$(id).value;save();if(source){publicFrame=false;reset();update()}};
  }
  return {images,start,stop,receive,update,roster,close,
    welcome(enabled){supported=enabled===true},
    picker(){for(const id of ['pickerPreview','androidPreview']){
      $(id).value=prefs.previewMode;$(id).parentElement.hidden=!supported;
    }},
  };
}
