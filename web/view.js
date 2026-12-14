const $=id=>document.getElementById(id);
const show=(id,visible=true)=>{$(id).hidden=!visible};
const txt=(id,value)=>{$(id).textContent=value};
const el=(tag,cls='',value='')=>{
  const n=document.createElement(tag);n.className=cls;n.textContent=value;return n;
};
function icon(name,on=false){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'),use=document.createElementNS(ns,'use');
  svg.setAttribute('class','ico'+(on?' on':''));svg.setAttribute('aria-hidden','true');
  use.setAttribute('href','#i-'+name);svg.append(use);return svg;
}
function button(sym,title,fn,cls=''){
  const b=el('button','icon '+cls);b.type='button';b.title=title;b.setAttribute('aria-label',title);
  b.onclick=fn;b.append(icon(sym));return b;
}
function setButton(id,sym,title,label='',active=null){
  const b=$(id);b.title=title;b.setAttribute('aria-label',title);
  b.replaceChildren(icon(sym));if(label)b.append(el('span','',label));
  if(active!==null)b.setAttribute('aria-pressed',active);
}
export {$,show,txt,el,icon,button,setButton};
import {prefs,save,person} from './settings.js';
import {quality} from './adaptive.js';
let toastTimer;
export function toast(msg){
 txt('toast',msg);show('toast');clearTimeout(toastTimer);
 toastTimer=setTimeout(()=>show('toast',false),5000);
}
export function panel(id){
 for(const s of $('dialog').children)if(s.tagName==='SECTION')s.hidden=s.id!==id;
 if(!$('dialog').open)$('dialog').showModal();
 $('dialog').scrollTop=0;
}
export function confirmAction(title,text,fn){
 txt('confirmTitle',title);txt('question',text);panel('confirmPanel');
 $('yes').onclick=()=>{$('dialog').close();fn()};
}
export function avatar(u){
 const a=el('div','avatar');
 if(u.avatar){const img=el('img');img.src=u.avatar;img.alt='';a.append(img)}
 else a.textContent=[...u.name][0]?.toUpperCase()||'L';
 const d=el('i',u.status||'online');d.title={away:'Ausente',busy:'Ocupado',online:'Disponível'}[u.status||'online'];if(u.device&&u.device!=='unknown'){
  d.append(icon(u.device));d.title+=' · '+({phone:'Celular',tablet:'Tablet',desktop:'Computador',browser:'Navegador',multiple:'Vários aparelhos',laptop:'Notebook'}[u.device]||'');
 }
 if(u.active===false)d.className='offline';
 a.append(d);return a;
}
export function range(label,target,key,change,max=100){
 const row=el('label','range'),bar=el('input'),number=el('span');
 bar.type='range';bar.min=0;bar.max=max;bar.value=target[key];bar.setAttribute('aria-label',label);
 number.textContent=bar.value+'%';
 bar.oninput=()=>{target[key]=Number(bar.value);number.textContent=bar.value+'%';change();save()};
 row.append(el('span','',label),bar,number);return row;
}
export function volumeControl(u,kind,mesh){
 const p=person(mesh.addr(u.id)),voice=kind==='voice',k=voice?'muteVoice':'muteStream';
 const r=el('div','fader');
 const mute=button('volume-2','Silenciar',()=>{p[k]=!p[k];save();mesh.mixAll();update()});
 function update(){
  mute.replaceChildren(icon(p[k]?'volume-x':'volume-2'));
  mute.title=(p[k]?'Ouvir ':'Silenciar ')+(voice?'voz de ':'tela de ')+u.name;
  mute.setAttribute('aria-label',mute.title);mute.setAttribute('aria-pressed',p[k]);
 }
 update();
 r.append(mute,range((voice?'Voz de ':'Som de ')+u.name,p,kind,()=>mesh.mixAll()));return r;
}
export function people({previews,users,me,mesh,host,inspect,requestView,remove,send}){
 const list=$('roster');list.replaceChildren();
 for(const u of users){
  const card=el('div','member');card.dataset.uid=u.id;
  const row=el('div','person'),who=el('div','who'),peer=mesh.peers.get(u.id);
  const self=me===u.id;
  const line=[u.id===0?'Anfitrião':'',u.user?'@'+u.user:'',u.note].filter(Boolean);
  who.append(el('strong','',u.name+(self?' (você)':'')),el('small','',!u.active?'Reconectando…':line.join(' · ')||'Na sala'));
  row.append(avatar(u),who,icon(u.mic?'mic':'mic-off',u.mic));
  for(const hit of [row.firstChild,who]){
   hit.tabIndex=0;hit.setAttribute('role','button');hit.onclick=()=>inspect(u);hit.onkeydown=e=>{if(e.key==='Enter'||e.key===' ')hit.click()};
  }
  if(u.screen)row.append(icon('monitor-up',true));
  if(host&&!self&&u.id!==0&&users.find(p=>p.id===me)?.role>u.role)row.append(button('user-minus','Remover '+u.name,()=>remove(u)));
  card.append(row);
  if(u.camera&&u.active&&!mesh.chatOnly){
   const cam=el('video','webcam');cam.autoplay=true;cam.playsInline=true;cam.muted=true;
   cam.srcObject=self&&mesh.tracks[3]?new MediaStream([mesh.tracks[3]]):peer?.camera||null;
   cam.classList.toggle('mirror',self&&prefs.mirror);card.append(cam);
  }
  if(!self&&u.active&&!mesh.chatOnly){
   const bar=el('div','mixbar'),meter=el('small','signal');
   bar.append(volumeControl(u,'voice',mesh),meter);
   if(peer?.status==='failed')bar.append(button('refresh-cw','Reconectar',()=>send({t:'retry',to:u.id})));
   card.append(bar);
   if(u.screen){
    const active=!!mesh.inbound.get(u.id);
    const preview=previews?.get(u.id);
    if(preview&&!active){
     const still=el('button','still');
     still.setAttribute('aria-label','Abrir transmissão de '+u.name);
     const img=el('img');img.alt='';img.src=preview.src;
     still.append(img,el('span','','AO VIVO'));
     still.onclick=()=>requestView(u.id,true);
     card.append(still);
    }
    const b=button(active?'eye-off':'eye',active?'Parar de assistir':'Assistir',()=>requestView(u.id,!active),'watch');
    b.append(el('span','',b.title));card.append(b);
   }
  }
  list.append(card);
 }
}
export function levels(mesh,me,talking){
 for(const card of $('roster').children){
  const id=Number(card.dataset.uid),p=mesh.peers.get(id),stats=p?.stats;
  card.classList.toggle('talking',id===me?talking:!!p?.talking);
  const span=card.querySelector('.signal');if(!span)continue;
  span.textContent=!p?'Em espera':p.status==='failed'?'Reconectando':p.status!=='connected'?'Conectando':stats?.rtt!=null?stats.rtt+' ms':'Conectado';
  span.title=quality(stats);
 }
}
// Local viewport only. Each live track and its subscription stay unchanged.
function viewport(node,video,caption){
 let scale=1,x=0,y=0,drag;
 const controls=el('div','zoomControls'),level=el('output','zoomLevel','100%');
 const bounds=(n,max)=>Math.max(-max,Math.min(max,n));
 function paint(){
  const w=node.clientWidth,h=node.clientHeight;
  const fit=video.videoWidth?Math.min(w/video.videoWidth,h/video.videoHeight):1;
  x=bounds(x,Math.max(0,((video.videoWidth||w)*fit*scale-w)/2));
  y=bounds(y,Math.max(0,((video.videoHeight||h)*fit*scale-h)/2));
  video.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
  node.classList.toggle('magnified',scale>1);
  level.textContent=Math.round(scale*100)+'%';
  smaller.disabled=scale<=.5;larger.disabled=scale>=3;
 }
 function resize(value){scale=Math.min(3,Math.max(.5,value));paint()}
 const smaller=button('minus','Diminuir visualização',()=>resize(scale-.25));
 const larger=button('plus','Ampliar visualização',()=>resize(scale+.25));
 const center=button('center','Centralizar',()=>{x=0;y=0;paint()});
 const reset=el('button','zoomReset','Ajustar');
 reset.onclick=()=>resize(1);
 controls.hidden=true;
 controls.append(smaller,level,larger,center,reset);
 const toggle=button('zoom','Ajustar visualização',()=>{
  controls.hidden=!controls.hidden;toggle.setAttribute('aria-expanded',!controls.hidden);paint();
 });
 toggle.setAttribute('aria-expanded','false');
 caption.append(toggle);node.append(controls);
 video.onpointerdown=e=>{
  if(scale<=1||e.button!==0)return;
  drag={id:e.pointerId,x:e.clientX-x,y:e.clientY-y};
  video.setPointerCapture(e.pointerId);
 };
 video.onpointermove=e=>{
  if(drag?.id!==e.pointerId)return;
  x=e.clientX-drag.x;y=e.clientY-drag.y;paint();
 };
 video.onlostpointercapture=()=>drag=null;
 video.onresize=paint;
 const observer=new ResizeObserver(paint);
 observer.observe(node);
 return ()=>observer.disconnect();
}
export class Grid{
 constructor(callbacks){Object.assign(this,callbacks);this.tiles=new Map();this.focus=null;
 this.observer=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){const t=this.tiles.get(Number(target.dataset.id));if(t)t.visible=isIntersecting}
  this.update();
 },{threshold:.05});
 this.onVisibility=()=>this.update();document.addEventListener('visibilitychange',this.onVisibility);
 this.onFull=()=>this.update();document.addEventListener('fullscreenchange',this.onFull);
 }
 clear(){
  this.observer.disconnect();document.removeEventListener('visibilitychange',this.onVisibility);document.removeEventListener('fullscreenchange',this.onFull);
  for(const [id] of this.tiles)this.drop(id);
 }
 drop(id){
  const t=this.tiles.get(id);if(!t)return;
  t.dispose();this.observer.unobserve(t.node);t.video.pause();t.video.srcObject=null;t.node.remove();this.tiles.delete(id);
  if(this.focus===id)this.focus=null;
 }
 add(u){
  const id=u.id,node=el('section','tile'),video=el('video'),caption=el('div','caption'),bottom=el('div','tilebar');
  const wait=el('div','wait','Aguardando vídeo…'),name=el('strong',''),stats=el('span','tileStats');
  node.dataset.id=id;video.autoplay=true;video.muted=true;video.playsInline=true;
  video.onplaying=()=>wait.hidden=true;video.onwaiting=()=>wait.hidden=false;
  const pin=button('pin','Destacar',()=>{this.focus=this.focus===id?null:id;this.sync()});
  const full=button('maximize','Tela cheia',async()=>{
   try{if(document.fullscreenElement)await document.exitFullscreen();else if(node.requestFullscreen)await node.requestFullscreen();else if(video.webkitEnterFullscreen)video.webkitEnterFullscreen();else throw Error()}catch{toast('Tela cheia indisponível.')}
  });
  caption.append(el('span','dot'),name,el('div','grow'),pin);
  if(document.pictureInPictureEnabled&&video.requestPictureInPicture){
   caption.append(button('picture-in-picture-2','Janela flutuante',async()=>{
    try{if(document.pictureInPictureElement===video)await document.exitPictureInPicture();else await video.requestPictureInPicture()}catch{toast('Aguarde o vídeo ou verifique a permissão da janela flutuante.')}
   }));
   video.onenterpictureinpicture=()=>this.update();video.onleavepictureinpicture=()=>this.update();
  }
  const dispose=viewport(node,video,caption);
  caption.append(full);
  if(id!==this.me)caption.append(button('x','Parar de assistir',()=>this.watch(id,false)));
  bottom.append(stats);
  if(id!==this.me)bottom.append(volumeControl(u,'stream',this.mesh));
  if(id!==this.me&&this.me===0)bottom.append(button('monitor-stop','Encerrar a transmissão de '+u.name,()=>this.stopOther(u),'danger'));
  node.append(video,wait,caption,bottom);
  const tile={id,dispose,node,video,caption,stats,name,wait,pin,visible:true,stream:null};
  this.tiles.set(id,tile);$('grid').append(node);this.observer.observe(node);
  return tile;
 }
 sync(){
  // An Android projection may include Lume itself. Avoid a recursive mirror.
  const current=this.users().filter(u=>u.screen&&u.active&&
    (u.id===this.me ? !window.mobileLume?.screen : this.selected.has(u.id)));
  for(const [id] of this.tiles)if(!current.some(u=>u.id===id))this.drop(id);
  for(const u of current){
   const t=this.tiles.get(u.id)||this.add(u);
   t.name.textContent=this.me===u.id?'Sua tela':u.name;
   t.stream=this.me===u.id?this.self()?.stream:this.mesh.peers.get(u.id)?.video;
   const focus=this.focus===u.id;
   t.node.classList.toggle('focus',focus);t.pin.replaceChildren(icon(focus?'pin-off':'pin'));t.pin.title=focus?'Voltar à grade':'Destacar';
  }
  const n=current.length;show('grid',n>0);show('empty',!n);
  $('grid').className=(n===1?'solo':n>4?'many':'few')+(this.focus!=null&&n>1?' pinned':'');
  this.update();
 }
 update(){
  const active=[...this.tiles.values()].filter(t=>document.pictureInPictureElement===t.video||(!document.hidden&&t.visible&&(!document.fullscreenElement||document.fullscreenElement===t.node)));
  const primary=active.find(t=>t.id===this.focus)||active.find(t=>t.id!==this.me)||active[0];
  for(const t of this.tiles.values()){
   const visible=active.includes(t);
   const source=visible&&t.stream?.getVideoTracks().length?t.stream:null;
   if(t.video.srcObject!==source){
    t.video.srcObject=source;t.wait.hidden=false;
    if(source)t.video.play().catch(()=>{});
   }
   if(t.id===this.me)continue;
   let level=visible?(t===primary||document.pictureInPictureElement===t.video?2:1):0;
   if(visible&&prefs.performance==='high'&&active.length===2&&this.focus==null)level=2;
   if(prefs.lowData&&level)level=1;
   if(t.request!==level){t.request=level;this.send({t:'watch',to:t.id,level})}
  }
 }
 stats(){
  for(const t of this.tiles.values()){
   let label=[];
   if(t.id===this.me){
    const tr=this.self()?.track?.getSettings();
    if(tr?.height)label.push(tr.width+'×'+tr.height);
    const samples=[...this.mesh.peers.values()].map(p=>p.stats).filter(s=>s?.up>0);
    if(samples.length){if(samples[0].outFps!=null)label.push(Math.round(samples[0].outFps)+' fps');label.push(samples.reduce((n,v)=>n+v.up,0)+' kb/s ↑')}
    else label.push('Prévia local');
   }else{
    const v=this.mesh.peers.get(t.id)?.stats;
    if(t.video.videoWidth)label.push(t.video.videoWidth+'×'+t.video.videoHeight);
    if(v?.fps!=null)label.push(Math.round(v.fps)+' fps');
    if(v?.kbps!=null)label.push(v.kbps+' kb/s');
    if(v?.rtt!=null)label.push(v.rtt+' ms',quality(v));
   }
   t.stats.textContent=label.join(' · ');t.stats.title=t.stats.textContent;
  }
 }
}
