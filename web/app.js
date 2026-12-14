import {sharing} from './sharing.js';
import {handoff} from './handoff.js';
import {updates} from './updates.js';
import {effects,cue} from './effects.js';
import {diagnostics,warning} from './diagnostics.js';
import {cameraControls} from './camera.js';
import {account,device,identity,proof,syncProfile} from './identity.js';
import {configure,setupAdmin,inspect} from './admin.js';
import {Mesh} from './rtc.js';
import {connect as bridge} from './native.js';
import {loadMedia} from './media.js';
import {profile,prefs,load,save,invitation,code,thumbnail} from './settings.js';
import {microphone,devices} from './audio.js';
import {capture,sizing} from './capture.js';
import {$,show,txt,el,icon,button,setButton,panel,confirmAction,avatar,range,toast,people,levels,Grid} from './view.js';
const returning=history.state?.lumeDownload;
const params=new URLSearchParams(location.hash.slice(1)),localKey=params.get('h'),invited=params.get('i')||returning?.key;
const pin=params.get('p')||returning?.pin;
const inviteUrl=location.origin+'/#i='+invited+(pin?'&p='+pin:'');
history.replaceState(null,'',location.pathname);
let host=!!localKey,local=false,lan=false,started=false,closed=false,locked=false,me,capacity;
let ws,endpoint,hello,sessionToken,mesh,grid,startTime,ticker,meter,attempt=0,deadline=0,nextAttempt,timeout;
let users=[],waiting=[],profiles=new Map(),selected=new Set(),unread=0,muted=false;
let captureRequest,microphoneRequest,sourceVersion=0;
let captureFormat="";
let screen=null,mic=null,talking=false,requesting=false,choosing=false,epoch=0,photo='';
let native=null,platform,joining=false;
const send=obj=>{if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify(obj))};
const opt=(id,v,label)=>{const o=el('option','',label);o.value=v;$(id).append(o)};
const username=s=>s.toLowerCase().normalize('NFD').replace(/[^a-z0-9._-]/g,'').slice(0,22);
function report(e){warning('capture');return e.name==='NotAllowedError'?'Seleção cancelada ou sem permissão no sistema.':e.message||'Não foi possível iniciar a captura.'}
function status(title,reason,pin=''){
 show('lobby');show('room',false);show('start',false);show('handoff',false);show('status');txt('headline',title);txt('reason',reason);
 show('pin',!!pin);show('cancel',!!pin);txt('pin',pin);show('restart',closed&&!!(native?.canRestart||window.mobileLume));
}
function error(msg){
 native?.call?.(false).catch(()=>{});
 show('status',false);show('start');show('error');txt('error',msg);
 $('online').disabled=false;
}
function tab(chat){
 show('chat',chat);show('people',!chat);$('chatTab').classList.toggle('selected',chat);$('peopleTab').classList.toggle('selected',!chat);
 if(chat){unread=0;show('unread',false);$('messages').scrollTop=$('messages').scrollHeight;$('message').focus()}
}
function changeRole(create){
 host=create;show('joinTabs',!!localKey);show('createFields',create);show('joinFields',!create&&!invited);
 $('createTab').classList.toggle('selected',create);$('joinTab').classList.toggle('selected',!create);
 txt('action',create?'Criar sala':'Pedir para entrar');show('error',false);
 if(!create)txt('explain','A sala pode exigir aprovação. Participantes podem ver seu IP em conexões diretas.');
 else if($('route').value==='online')txt('explain','Um link temporário da Cloudflare conecta os convidados. A entrada segue a política da sala.');
 else if($('route').value==='local')txt('explain','Para testar, abra o convite em outra aba deste computador.');
 else txt('explain','A sala usará o endereço local escolhido. Compartilhe o código apenas com amigos na mesma rede.');
}
$('createTab').onclick=()=>changeRole(true);$('joinTab').onclick=()=>changeRole(false);
$('route').onchange=()=>changeRole(true);
$('help').onclick=()=>panel('info');
$('restart').onclick=()=>native?native.restart():location.reload();
$('save').addEventListener('click',syncProfile);
for(const id of ['close','back','save','understood'])$(id).onclick=()=>$('dialog').close();
$('dialog').onclose=()=>{if(!$('picker').hidden&&!screen&&!choosing){sourceVersion++;audioVersion++;native?.stop().catch(()=>{})}};
$('profile').onclick=()=>{
 for(const id of ['private','hideDevice'])$(id).checked=prefs[id];$('bio').value=prefs.bio;$('username').disabled=!!account;
 photo=prefs.avatar;txt('profileError','');$('username').value=prefs.user;
 $('display').value=started?prefs.name:($('name').value||prefs.name);$('note').value=prefs.note;$('presence').value=prefs.status;
 $('image').value='';showPhoto();panel('account');
};
function showPhoto(){$('picture').replaceChildren(avatar({name:$('display').value||'L',avatar:photo,status:$('presence').value}))}
$('clear').onclick=()=>{photo='';$('image').value='';showPhoto()};
$('presence').onchange=showPhoto;$('display').oninput=showPhoto;
$('image').onchange=async()=>{try{photo=await thumbnail($('image').files[0]);showPhoto();txt('profileError','')}catch(e){txt('profileError',report(e))}};
function validName(name){return /^[\p{L}\p{N} ._'-]{1,26}$/u.test(name)}
$('saveProfile').onclick=()=>{
 const name=$('display').value.trim();
 const user=$('username').value.trim().toLowerCase()||(username(name).length>=2?username(name):'lume'+crypto.randomUUID().slice(0,6));
 if(!/^[a-z0-9._-]{2,22}$/.test(user)||!validName(name)){txt('profileError','Preencha o nome e use 2 a 22 letras sem acento, números, ponto, hífen ou _ no usuário.');return}
 if(users.some(u=>u.id!==me&&(u.user===user||u.name.toLowerCase()===name.toLowerCase()))){txt('profileError','Nome ou usuário em uso na sala.');return}
 Object.assign(prefs,{bio:$('bio').value,private:$('private').checked,hideDevice:$('hideDevice').checked,avatar:photo,status:$('presence').value,note:$('note').value.trim(),user,name});save(true);social.update();syncProfile();$('name').value=name;
 if(started)announce();$('dialog').close();
};
$('invite').onclick=()=>{
 txt('inviteText',locked?'Destranque a sala para receber novos pedidos.':lan?'Use o código no aplicativo Lume na mesma rede. O navegador não aceita este certificado local.':local?'Abra o link em outra aba no mesmo computador.':'Envie o convite em particular. Confirme os seis dígitos com seu amigo antes de aceitar.');
 show('copy',!lan);$('link').value=lan?code(currentInvite):currentInvite;panel('invitePanel');
};
let lastProfile=0,profileTimer;
function announce(){
 clearTimeout(profileTimer);
 const pause=Math.max(0,850-(Date.now()-lastProfile));
 profileTimer=setTimeout(()=>{if(!closed&&mesh){send({...profile(),bio:prefs.bio,device:device(),...(prefs.private?{note:'',avatar:'',bio:'',status:'online'}:{})});lastProfile=Date.now()}},pause);
}
let currentInvite='';
const social=sharing(()=>({api:native,clientId:native?.discordId,
 connected:!!mesh&&!closed,screen,camera,watching:!!mesh?.inbound.size,
 participants:users.filter(u=>u.active).length,host,locked,invite:currentInvite}),send,redraw);
async function copy(value){
 try{await navigator.clipboard.writeText(value);$('dialog').close();toast('Convite copiado.')}
 catch{$('link').value=value;$('link').focus();$('link').select();txt('inviteText','Copie o texto selecionado com Ctrl+C ou ⌘C.')}
}
$('copy').onclick=()=>copy(currentInvite);$('code').onclick=()=>copy(code(currentInvite));
$('rotate').onclick=()=>send({t:'rotate'});
$('lock').onclick=()=>send({t:'lock',on:!locked});
$('cancel').onclick=()=>finish('Você cancelou o pedido.');
$('leave').onclick=()=>host?confirmAction('Encerrar a sala?','Todos serão desconectados e os convites vão expirar.',()=>finish('Você encerrou a sala.')):finish('Você saiu da sala.');
$('peopleTab').onclick=()=>tab(false);$('chatTab').onclick=()=>tab(true);
$('compose').onsubmit=e=>{
 e.preventDefault();const text=$('message').value.trim();
 if(text)send({t:'chat',text});$('message').value='';$('message').focus();
};
function chat(m){
 if(m.id!==me&&document.hidden&&prefs.notifications&&prefs.status!=='busy')window.mobileLume?.notify().catch(()=>warning('notification'));
 show('noMessages',false);
 const block=el('div');block.append(el('strong','',m.id===me?'Você':m.name),el('time','',new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})),el('p','',m.text));
 block.dataset.message=m.message;
 if(users.find(u=>u.id===me)?.role>=2)block.append(button('x','Apagar mensagem',()=>send({t:'erase',message:m.message})));
 const log=$('messages');log.append(block);if(log.children.length>101)log.children[1].remove();
 log.scrollTop=log.scrollHeight;if($('chat').hidden){show('unread');txt('unread',++unread)}
}
function queue(){
 const q=$('queue');q.replaceChildren();show('queue',waiting.length>0);if(!waiting.length)return;
 q.append(el('p','','Confirme o código com seu amigo'));
 for(const u of waiting){
  const row=el('div','request'),who=el('div','who');
  who.append(el('strong','',u.name),el('small','','Código '+u.pin+(u.uid?' · ID '+u.uid.slice(0,10):' · Visitante')));
  row.append(who,button('check','Aceitar '+u.name,()=>send({t:'admit',id:u.id}),'primary'),button('x','Recusar '+u.name,()=>send({t:'remove',id:u.id}),'danger'));
  q.append(row);
 }
}
function watch(id,on){
 if(on)selected.add(id);else{selected.delete(id);send({t:'watch',to:id,level:0})}
 redraw();
}
function redraw(){
 if(!mesh||closed)return;
 const active=users.filter(u=>u.screen&&u.active);
 txt('count',users.length+'/'+capacity);
 txt('prompt',active.length?'Telas disponíveis':users.length<=1?'Tudo pronto por aqui':'Quem vai transmitir?');
 txt('sub',active.length?'Escolha Assistir ao lado de um participante.':users.length<=1?(local?'Abra o convite em outra aba para testar.':'Use Convidar para chamar seus amigos.'):'Use Compartilhar tela para iniciar sua transmissão.');
 if(window.mobileLume?.screen&&screen){
  txt('prompt','Você está compartilhando a tela');
  txt('sub','Volte ao aplicativo que quer mostrar. Para encerrar, toque em Parar transmissão.');
 }else if(window.mobileLume&&camera&&!active.length){
  txt('prompt','Câmera ligada');
  txt('sub','Veja seu vídeo em Pessoas. Toque em Câmera para desligar ou trocar a lente.');
 }
 setButton('lock',locked?'lock-open':'lock-keyhole',locked?'Destrancar sala':'Trancar sala',locked?'Destrancar sala':'Trancar sala');
 people({previews:social.images,users,me,mesh,inspect,host:users.find(u=>u.id===me)?.role>=2,requestView:watch,send,remove:u=>confirmAction('Remover participante?',u.name+' perderá o acesso à sessão. Tranque a sala para impedir novos pedidos.',()=>send({t:'remove',id:u.id}))});
 levels(mesh,me,talking);grid?.sync();
}
let camera=null;
const closeCamera=cameraControls((track,notify)=>{
 const was=!!camera;camera=track;if(was!==!!track)cue(track?'cameraOn':'cameraOff');
 if(notify&&was!==!!track)send({t:'camera',on:!!track});
 update();redraw();
});
function controls(){
 social.update();
 const mask=users.find(u=>u.id===me)?.mask||0;
 $('mic').disabled=!!(mask&1);$('camera').disabled=!!(mask&4);
 $('camera').setAttribute('aria-pressed',!!camera);
 show('swap',!!screen&&!choosing&&!window.mobileLume?.screen);
 setButton('mic',mic?'mic':'mic-off',mic?'Desligar microfone':'Ligar microfone','',!!mic);
 setButton('sound',muted?'volume-x':'volume-2',muted?'Ouvir a sala':'Silenciar a sala','',muted);
 const label=screen?'Parar transmissão':choosing?'Escolhendo…':'Compartilhar tela';
 setButton('share',screen?'monitor-stop':'monitor-up',label,label);
 $('share').disabled=choosing||!!(mask&2);$('share').className=screen?'danger':'primary';
 const sound=screen?.audio?.readyState==='live';
 show('sending',!!screen);
 if(screen)txt('sending',(sound?'Tela com áudio':'Tela sem áudio')+(captureFormat?' · '+captureFormat:''));
 native?.indicator(sound?'sound':!!screen,!!mic,!!camera).catch(()=>{});
}
function update(){
 const self=users.find(u=>u.id===me);
 mesh?.update([self?.screen?screen?.track||null:null,self?.mic?mic?.track||null:null,self?.screen?screen?.audio||null:null,self?.camera?camera:null]);
 controls();
}
function endCapture(notify=true){
 captureRequest?.abort();screen?.close();screen=null;social.stop();if(notify){send({t:'share',on:false});cue('shareOff')};update();redraw();
}
function silence(notify=true){if(mic)cue("micOff");mic?.close();mic=null;talking=false;if(notify)send({t:'mic',on:false});update()}
$('mic').onclick=async()=>{
 if(mic){silence();return}
 if(requesting)return;
 requesting=true;const start=epoch;microphoneRequest=new AbortController();
 try{
  const result=await microphone(()=>silence(),v=>talking=v,microphoneRequest.signal);
  if(start!==epoch||closed){result.close();return}
  mic=result;cue("micOn");send({t:'mic',on:true});update();
 }catch(e){if(start===epoch&&!closed)toast(report(e))}finally{requesting=false;microphoneRequest=null}
};
function hear(value){
 if(muted!==value)cue(value?'outputOff':'outputOn');muted=value;mesh.silent=value;show('unlock',false);mesh.mixAll();controls();
}
$('sound').onclick=()=>hear(!muted);$('unlock').onclick=()=>hear(false);
function cleanup(){
 epoch++;sourceVersion++;audioVersion++;captureRequest?.abort();microphoneRequest?.abort();clearTimeout(profileTimer);clearInterval(ticker);clearInterval(meter);
 closeCamera(false);grid?.clear();grid=null;mesh?.close();mesh=null;social.close();
 screen?.close();screen=null;mic?.close();mic=null;talking=false;
 native?.stop?.().catch(()=>{});controls();$('dialog').close();
}
function finish(reason){
 if(closed)return;closed=true;native?.call?.(false).catch(()=>{});clearTimeout(nextAttempt);clearTimeout(timeout);
 send({t:'leave'});ws?.close();cleanup();sessionToken='';currentInvite='';$('link').value='';
 $('messages').replaceChildren();$('roster').replaceChildren();$('queue').replaceChildren();
 show('invite',false);show('roominfo',false);show('toast',false);
 status(started?'Sala encerrada':'Pedido encerrado',reason+(native?.canRestart?'':host?' Abra o programa para criar outra sala.':' Abra o convite para voltar.'));
}
function metrics(){
 const secs=Math.floor((Date.now()-startTime)/1000),pad=n=>String(n).padStart(2,'0');
 txt('timer',(secs>=3600?pad(Math.floor(secs/3600))+':':'')+pad(Math.floor(secs/60)%60)+':'+pad(secs%60));
 if(secs%2===0)mesh?.sample().then(()=>grid?.stats());
}
function message(m){
 switch(m.t){
 case 'challenge':
  {
   const challenged=ws;
   proof(m.challenge,endpoint).then(data=>{
    if(challenged===ws&&ws.readyState===1&&!closed)send({...hello,...data});
   }).catch(()=>{
    if(challenged!==ws||closed)return;
    ws=null;clearTimeout(timeout);challenged.close();error('Não foi possível validar sua conta. Entre novamente.');
   });
   break;
  }
 case 'roomImage':show('roomIcon',!!m.image);if(m.image)$('roomIcon').src=m.image;break;
 case 'policy':configure(m,me);break;
 case 'erase':for(const item of $('messages').children)if(item.dataset.message===String(m.message))item.remove();break;
 case 'pending':status('Aguardando aprovação','Confirme o código com o anfitrião. O pedido vale por dois minutos.',m.pin);break;
 case 'preview':case 'publicFrame':social.receive(m);break;
 case 'welcome':
  social.welcome(m.previews);
  cue(started?'back':'accepted');
  if(!started)startTime=Date.now();else toast('Reconectado. Ative o microfone e a tela novamente se quiser.');
  started=true;deadline=attempt=0;me=m.id;local=m.local;lan=m.lan;capacity=m.limit;sessionToken=m.resume;
  users=[];profiles.clear();waiting=[];queue();
  mesh=new Mesh(me,m.ice,send,redraw,toast,()=>show('unlock'));mesh.silent=muted;
  grid=new Grid({me,selected,mesh,watch,send,users:()=>users,self:()=>screen,stopOther:u=>send({t:'stop',id:u.id})});
  show('room');show('lobby',false);show('roominfo');show('invite',host);show('hostTools',host);
  if(host)setButton('leave','phone-off','Encerrar sala');
  setButton('options','sliders-horizontal','Áudio e desempenho');
  ticker=setInterval(metrics,1000);meter=setInterval(()=>{mesh?.activity();if(mesh)levels(mesh,me,talking)},300);
  lastProfile=0;announce();controls();break;
 case 'invite':
  if(currentInvite&&currentInvite!==m.url)txt('inviteText','Convite renovado. O anterior foi invalidado. Para publicar o novo no Discord, autorize novamente.');
  currentInvite=m.url;social.update();$('link').value=lan?code(m.url):m.url;break;
 case 'queue':
  if(m.people.length>waiting.length){cue('request');tab(false);toast('Novo pedido de entrada. Confira o código antes de aceitar.')}
  waiting=m.people;queue();break;
 case 'profile':profiles.set(m.id,m);break;
 case 'state':{
  const self=users.find(u=>u.id===me);
  if(users.length)for(const incoming of m.users){
   if(incoming.id===me)continue;
   const previous=users.find(u=>u.id===incoming.id);
   if(incoming.screen&&incoming.active&&!previous?.screen)cue('shareOn');
  }
  if(users.length&&users.length!==m.users.length)cue(users.length<m.users.length?'enter':'leave');
  capacity=m.limit;configure(m,me);
  users=m.users.map(u=>({...profiles.get(u.id),...u}));locked=m.locked;
  for(const id of profiles.keys())if(!users.some(u=>u.id===id))profiles.delete(id);
  for(const id of selected)if(!users.some(u=>u.id===id&&u.screen&&u.active))selected.delete(id);
  txt('mode',locked?'Sala trancada':m.name|| (lan?'Rede local':local?'Teste local':'Sala privada'));
  if(self?.screen&&!users.find(u=>u.id===me)?.screen)endCapture(false);
  const current=users.find(u=>u.id===me);
  if(current?.mask&1){microphoneRequest?.abort();if(mic)silence(false)}
  if(current?.mask&2){captureRequest?.abort();if(screen)endCapture(false)}
  if(current?.mask&4)closeCamera(false);
  social.roster(users);mesh.sync(users);update();redraw();break;
 }
 case 'watch':case 'view':{
  const map=m.t==='watch'?mesh.outbound:mesh.inbound;
  if(m.level)map.set(m.id,m.level);else map.delete(m.id);
  mesh.sync();social.update();redraw();break;
 }
 case 'signal':mesh.receive(m.from,m.data);break;
 case 'retry':if(mesh.peers.has(m.id)){mesh.connect(m.id);mesh.sync();redraw()}break;
 case 'chat':cue(m.id===me?'sent':'received');chat(m);break;
 case 'notice':toast(m.msg);break;
 case 'end':if(!started)cue('denied');finish(m.reason);break;
 }
}
function reconnect(){
 if(!deadline)deadline=Date.now()+30000;
 if(Date.now()>=deadline){finish('A sala não pôde ser recuperada.');return}
 status('Reconectando…','A captura foi interrompida por segurança. Tentaremos recuperar a sessão automaticamente.');
 show('roominfo',false);show('invite',false);
 const ms=Math.min(4500,450*2**attempt++)+Math.random()*300;
 nextAttempt=setTimeout(()=>connect(true),Math.min(ms,deadline-Date.now()));
}
function connect(retry=false){
 if(closed)return;
 if(retry&&Date.now()>=deadline){finish('A sala não pôde ser recuperada.');return}
 let socket;try{socket=new WebSocket(endpoint.replace(/^http/,'ws')+'/ws')}catch{return retry?reconnect():error('Endereço de sala inválido.')}
 ws=socket;let rejected=false;
 timeout=setTimeout(()=>socket.close(),retry?4500:50000);
 socket.onopen=()=>{if(socket!==ws)return;if(!retry&&account){socket.send('identify');return}send(retry?{name:prefs.name,key:'',resume:sessionToken,id:me}:hello)};
 socket.onmessage=e=>{
  if(socket!==ws||closed)return;
  let m;try{m=JSON.parse(e.data)}catch{socket.close();return}
  if(['welcome','end','error','pending'].includes(m.t))clearTimeout(timeout);
  if(m.t==='error'){rejected=true;socket.close();if(retry)finish(m.reason);else error(m.reason);return}
  message(m);
 };
 socket.onclose=()=>{
  if(socket!==ws||closed||rejected)return;
  clearTimeout(timeout);
  if(!started)return error('Não foi possível conectar. Confira o convite e tente novamente.');
  warning('connection');cue('lost');cleanup();reconnect();
 };
}
$('start').onsubmit=async e=>{
 e.preventDefault();if(joining||closed||ws?.readyState<2)return;
 const name=$('name').value.trim().replace(/\s+/g,' ');
 if(!validName(name))return error('Use até 26 letras, números, espaços, ponto, apóstrofo, hífen ou sublinhado.');
 try{
  joining=true;$('online').disabled=true;
  let target;
  if(host)target={origin:location.origin,key:localKey};
  else target=invitation(invited?inviteUrl:$('address').value);
  if(window.mobileLume&&!target.host.endsWith('.trycloudflare.com'))throw Error('Use o convite de internet do anfitrião.');
  if(target.pin){if(!native?.relay)throw Error('Abra o convite de rede local no app Lume.');target.origin=await native.relay(target.origin,target.pin)}
  prefs.name=name;
  if(!prefs.user)prefs.user=username(name).length>=2?username(name):'lume'+crypto.randomUUID().slice(0,6);
  save(true);endpoint=target.origin;
  const route=$('route').value;
  hello={name,key:target.key,online:host&&route==='online'};
  if(account)await syncProfile();
  if(closed)return;
  if(host&&account){
   const ids=state=>account.friends.filter(f=>f.state===state).slice(0,250).map(f=>f.id);
   hello.friends=ids('friend');hello.blocked=ids('blocked');
  }
  if(host&&!['local','online'].includes(route))hello.lan=route;
  await native?.call?.(true);$('online').disabled=true;show('error',false);
  status(host?'Abrindo a sala…':'Enviando pedido…',hello.online?'Criando um link temporário. Isso pode levar alguns segundos.':'Conectando ao Lume.');
  connect();
 }catch(err){error(report(err))}finally{joining=false}
};
window.addEventListener('sessionexpired',()=>{if(joining||ws&&ws.readyState<2)finish('A sessão da conta foi revogada ou expirou.')});
window.addEventListener('pagehide',()=>{
 if(!closed&&ws){
  closed=true;clearTimeout(nextAttempt);clearTimeout(timeout);
  send({t:'leave'});cleanup();ws.close();
 }
});
window.addEventListener('pageshow',e=>{
 if(e.persisted&&closed)status('Sessão encerrada','Reabra o convite para entrar novamente.');
});
window.addEventListener('storagefail',()=>toast('Não foi possível salvar as preferências neste dispositivo.'));
function presets(){
 $('preset').value=prefs.performance;$('resolution').value=prefs.height;$('fps').value=prefs.fps;
}
function adjust(){
 save();grid?.update();if(screen&&!window.mobileLume?.screen)sizing(screen.track).catch(()=>toast('Limite de vídeo indisponível para essa fonte.')).finally(update);
}
$('preset').onchange=()=>{
 prefs.performance=$('preset').value;
 [prefs.height,prefs.fps]={eco:[480,30],balance:[720,30],high:[1080,60]}[prefs.performance];presets();adjust();
};
$('resolution').onchange=()=>{prefs.height=Number($('resolution').value);adjust()};
$('fps').onchange=()=>{prefs.fps=Number($('fps').value);adjust()};
$('options').onclick=async()=>{
 panel('settings');presets();
 $('bitrate').value=prefs.bitrate;$('bitrate').onchange=()=>{prefs.bitrate=Math.max(0,Math.min(100,+$('bitrate').value));adjust()};
 $('lowData').checked=prefs.lowData;$('lowData').onchange=()=>{prefs.lowData=$('lowData').checked;adjust()};
 for(const k of ['noise','echo','autoGain']){
  $(k).checked=prefs[k];$(k).onchange=()=>{prefs[k]=$(k).checked;save()};
 }
 const change=()=>mesh?.mixAll();
 $('masters').replaceChildren(range('Voz',prefs,'calls',change),range('Telas',prefs,'streams',change));
 $('microLevels').replaceChildren(range('Ganho',prefs,'gain',()=>{},180),range('Limiar',prefs,'gate',()=>{}));
 const list=await devices().catch(()=>({inputs:[],outputs:[]}));
 for(const k of ['input','output']){
  $(k).replaceChildren();opt(k,'','Padrão do sistema');
  list[k+'s'].forEach((d,i)=>{if(d.deviceId&&d.deviceId!=='default')opt(k,d.deviceId,d.label||'Dispositivo '+(i+1))});
  $(k).value=prefs[k];$(k).onchange=()=>{prefs[k]=$(k).value;save();change()};
 }
 if(!('setSinkId' in HTMLMediaElement.prototype)){$('output').disabled=true;$('output').options[0].text='Use a saída do sistema'}
};
let audioVersion=0;
// In the browser the call itself plays through the browser. Leave it out by default.
const browsers=/chrom|firefox|brave|edge|opera|vivaldi|librewolf|zen/i;
const audioCards={
 app:['monitor-up','Janela','Som do programa'],
 mix:['volume-2','Aplicativos','Escolher fontes'],
 system:['sliders-horizontal','Sistema','Som do computador'],
 none:['volume-x','Sem áudio','Só a imagem']
};
function soundChoices(){
 const choices=$('soundChoices');choices.replaceChildren();
 for(const [value,[sym,name,info]] of Object.entries(audioCards)){
  if(![...$('audioMode').options].some(o=>o.value===value))continue;
  const b=button(sym,name,()=>{$('audioMode').value=value;optionsAudio()},'soundChoice');
  b.dataset.mode=value;b.append(el('strong','',name),el('small','',info));choices.append(b);
 }
}
function countAudio(){
 const mode=$('audioMode').value;
 const inputs=[...$('apps').querySelectorAll('input')];
 const checked=inputs.filter(x=>x.checked).length;
 const n=mode==='omit'?inputs.length-checked:checked;
 txt('audioCount',mode==='omit'?checked+' excluídos · '+n+' serão enviados':n+' selecionado(s)');
}
$('findApp').oninput=()=>{
 const needle=$('findApp').value.trim().toLocaleLowerCase();
 for(const label of $('apps').children)label.hidden=!label.textContent.toLocaleLowerCase().includes(needle);
};
$('scanAudio').onclick=()=>optionsAudio();
$('apps').onchange=countAudio;
async function optionsAudio(){
 const version=++audioVersion,mode=$('audioMode').value;
 const apps=$('apps');apps.replaceChildren();$('audioDevice').replaceChildren();
 for(const b of $('soundChoices').children)b.setAttribute('aria-pressed',b.dataset.mode===mode);
 const picking=['mix','exclude','omit'].includes(mode);
 show('appFilter',picking);show('audioCount',picking);$('findApp').value='';txt('audioCount','Procurando fontes…');
 show('apps',picking);show('audioDevice',mode==='device');
 txt('soundInfo',{
  none:'O microfone continua independente da tela.',
  system:'Outras chamadas e notificações podem ser ouvidas. Para mais privacidade, selecione os aplicativos.',
  tab:'Escolha uma aba e habilite o áudio no seletor. O Lume recusa outra superfície neste modo.',
  window:'Selecione uma janela e escolha o áudio da janela no seletor. Depende do sistema e do navegador.',
  device:'Escolha uma entrada virtual que receba apenas o aplicativo desejado. Não selecione o microfone da chamada.',
  mix:'Marque apenas os aplicativos que deseja enviar. Os demais ficam fora da mistura, inclusive aplicativos que abrirem depois.',
  omit:'Marque as fontes que devem ficar de fora. Só as fontes atuais desmarcadas serão enviadas. Discord e o navegador da chamada começam marcados. Novas fontes não entram sozinhas.',
  exclude:'O Windows permite excluir uma árvore de processos. Para evitar vários aplicativos, use a seleção de fontes.',
  app:'Escolha uma janela no seletor do sistema. O áudio inclui todo o programa, mesmo se ele tiver várias abas.'
 }[mode]);txt('pickError','');
 try{
  if(mode==='device'){
   const d=await devices();if(version!==audioVersion)return;
   opt('audioDevice','','Escolha uma entrada dedicada');
   d.inputs.forEach((x,i)=>{if(x.deviceId&&!['default','communications'].includes(x.deviceId))opt('audioDevice',x.deviceId,x.label||'Entrada '+(i+1))});
  }
  if(['mix','omit','exclude'].includes(mode)){
   const list=await native.sessions();if(version!==audioVersion)return;
   if(mode==='exclude')list.unshift({id:-1,label:'Lume e suas janelas'});
   if(!list.length)txt('pickError','Nenhum aplicativo com som foi detectado. Inicie o áudio e abra a seleção novamente.');
   for(const x of list){
    const label=el('label','check'),input=el('input');
    input.type=mode==='exclude'?'radio':'checkbox';input.name='app';input.value=x.id;
    input.checked=x.id===-1||(mode==='omit'&&(/discord/i.test(x.label)||native.shell==='browser'&&browsers.test(x.label)));
    label.append(input,el('span','',x.label));apps.append(label);
   }
   countAudio();
  }
 }catch{if(version!==audioVersion)return;txt('audioCount','');txt('pickError','Não foi possível consultar as entradas de áudio. Use uma fonte virtual ou compartilhe sem áudio.')}
}
$('audioMode').onchange=optionsAudio;
// System sound from the Rust core. On Windows only inside the app window, where
// the app can exclude its own process tree and so the voices of the call.
function nativeSystem(){return !!native?.processAudio&&(platform==='linux'||(platform==='win32'||platform==='darwin')&&native.shell==='window')}
$('share').onclick=()=>screen?endCapture():selectSource();
$('swap').onclick=()=>selectSource();
function selectSource(){
 social.picker();
 if(choosing)return;
 if(window.mobileLume?.screen){
  $('audioMode').replaceChildren();opt('audioMode','none','Sem áudio');
  for(const [key,id,setting] of [['mobileSize','resolution','height'],['mobileRate','fps','fps']]){
   $(key).replaceChildren(...Array.from($(id).options,o=>o.cloneNode(true)));
   $(key).value=prefs[setting];
  }
  $('mobileBitrate').value=prefs.bitrate;$('mobileSound').checked=false;
  panel('androidShare');return;
 }
 if(!navigator.mediaDevices?.getDisplayMedia)return toast('Este dispositivo não oferece captura de tela.');
 sourceVersion++;$('go').disabled=false;
 $('audioMode').replaceChildren();
 const byWindow=!!native?.processAudio&&native.shell==='window'&&(platform==='win32'||platform==='darwin');
 if(byWindow)opt('audioMode','app','Som da janela');
 opt('audioMode','none','Sem áudio');
 opt('audioMode','system',nativeSystem()&&platform!=='linux'?'Sistema sem o Lume':'Áudio do sistema');
 if(native?.shell!=='window'){
  opt('audioMode','tab','Som de uma aba');
  if(navigator.mediaDevices.getSupportedConstraints().windowAudio)opt('audioMode','window','Som de uma janela');
 }
 if(native?.processAudio){
  opt('audioMode','mix','Aplicativos selecionados');
  opt('audioMode','omit','Excluir da lista atual');
  if(platform==='win32'&&native.shell==='window')opt('audioMode','exclude','Sistema exceto um aplicativo');
 }
 opt('audioMode','device','Entrada de áudio dedicada');
 soundChoices();optionsAudio();panel('picker');
 txt('shareHeading',screen?'Trocar de tela':'Compartilhar tela');
 txt('shareAction',screen?'Escolher nova fonte':'Escolher tela ou janela');
 txt('pickText',screen?'A tela atual continua ao vivo até você confirmar a nova fonte.':'Selecione o áudio. Na próxima etapa, escolha a tela ou janela.');
};
$('startProjection').onclick=()=>{
 prefs.height=Number($('mobileSize').value);prefs.fps=Number($('mobileRate').value);
 prefs.bitrate=Math.min(100,Math.max(0,Number($('mobileBitrate').value)||0));save();
 if($('mobileSound').checked){opt('audioMode','playback','Som dos apps');$('audioMode').value='playback'}
 $('go').onclick();
};
$('go').onclick=async()=>{
 if(choosing)return;const old=screen;
 const choice=$('audioMode').value,mode=choice==='omit'?'mix':choice;
 const ids=[...$('apps').querySelectorAll(choice==='omit'?'input:not(:checked)':'input:checked')].map(x=>Number(x.value));
 if(choice==='omit'&&!ids.length)return txt('pickError','Nenhuma fonte restante. Desmarque uma que queira enviar ou selecione Sem áudio.');
 if(['mix','exclude'].includes(mode)&&(!ids.length||ids.length>16))return txt('pickError','Selecione de uma a dezesseis fontes de áudio.');
 if(mode==='device'&&!$('audioDevice').value)return txt('pickError','Selecione uma entrada dedicada.');
 const generation=epoch;choosing=true;captureRequest=new AbortController();controls();
 const device=$('audioDevice').value;
 $('dialog').close();
 try{
  // With the native core, system sound comes from Rust: on Windows without the
  // call itself, on Linux from the monitor of the default output.
  const pick=mode==='system'&&nativeSystem()?(platform==='win32'?{mode:'exclude',ids:[-1]}:{mode:'mix',ids:[-2]}):{mode,ids};
  let result;
  const ended=()=>{if(result&&screen===result)endCapture()};
  const audioChanged=()=>{
   if(!result||screen!==result)return;
   if(screen.audio?.readyState==='ended')screen.audio=null;
   update();
  };
  captureFormat='';
  const format=text=>{if(generation===epoch){captureFormat=text;controls()}};
  result=await capture({...pick,device,format,surface:mode==='tab'?'browser':'window'},ended,toast,captureRequest.signal,audioChanged);
  result.isolated=mode==='playback'||mode==='app'||mode==='mix'&&ids.every(id=>id>0)||pick.mode==='exclude'&&pick.ids[0]===-1||mode==='system'&&platform==='darwin'&&nativeSystem();
  if(closed||generation!==epoch){result.close();return}
  // Swapping keeps the call: the new tracks replace the old ones in place.
  if(old){
   try{await mesh.switchScreen(result)}catch(e){result.close();throw e}
   if(generation!==epoch||closed||old!==screen||result.track.readyState!=='live'){result.close();update();return}
  }
  screen=result;old?.close();if(!old){send({t:'share',on:true});cue('shareOn')};social.start();update();redraw();
 }catch(e){if(generation===epoch&&!closed)toast(report(e))}finally{choosing=false;captureRequest=null;controls()}
};
// Inside the Lume window the page behaves like an app: no browser menu, zoom,
// reload, print, find or history shortcuts.
function appScreen(){
 document.documentElement.classList.add('app');
 const editable=t=>t instanceof Element&&!!t.closest('input,textarea,#messages,#link');
 addEventListener('contextmenu',e=>{if(!editable(e.target))e.preventDefault()});
 addEventListener('wheel',e=>{if(e.ctrlKey)e.preventDefault()},{passive:false});
 addEventListener('dragstart',e=>{if(!editable(e.target))e.preventDefault()});
 addEventListener('keydown',e=>{
  const k=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey;
  if(['f5','f3','f7','browserback','browserforward','browserrefresh'].includes(k)||(e.altKey&&['arrowleft','arrowright','home'].includes(k))||(mod&&['r','p','f','g','u','s','o','n','t','w','j','h','d','l','+','=','-','0'].includes(k)))e.preventDefault();
 },true);
}
async function init(){
 native=window.lume=await bridge(localKey).catch(()=>null);platform=native?.platform;
 if(native?.shell==='window'||window.mobileLume)appScreen();
 if(native?.openData){
  show('openData');
  $('openData').onclick=()=>native.openData().catch(()=>txt('profileError','Não foi possível abrir a pasta.'));
 }
 if(native?.browserCapture){
  show('macHelp');
  if(!navigator.mediaDevices?.getDisplayMedia)txt('macNote','Esta janela não oferece captura de tela. Para transmitir, abra a sala no navegador antes de entrar.');
  $('macBrowser').onclick=async()=>{
   try{
    await native.browserCapture();
    status('Continue no navegador','Deixe o Lume aberto durante a chamada. Se recebeu um convite, cole o link no navegador.');
   }catch(e){error(e.message)}
  };
 }
 loadMedia();
 await load();updates();setupAdmin(send);await identity(localKey,()=>!!ws&&ws.readyState<2);effects(()=>!!screen?.audio&&!screen.isolated||choosing&&!screen);diagnostics(()=>mesh);$('name').value=prefs.name;
 if(!window.isSecureContext||!window.RTCPeerConnection)return status('WebRTC indisponível','Abra o aplicativo ou use um navegador compatível com WebRTC.');
 if(window.mobileLume){
  document.documentElement.classList.add('mobile');
  show('notificationsRow');$('notifications').checked=prefs.notifications;
  $('notifications').onchange=async()=>{
   prefs.notifications=$('notifications').checked&&await window.mobileLume.enable().catch(()=>false);
   $('notifications').checked=prefs.notifications;save();
  };
  changeRole(false);show('start');show('joinFields');show('joinTabs',false);
  txt('title','Entrar na sala');txt('intro','Cole o convite de internet do anfitrião.');
  window.mobileLume.onJoin(url=>{
   if(joining||ws&&ws.readyState<2)return toast('Saia da sala para abrir outro convite.');
   try{const target=invitation(url);if(!target.host.endsWith('.trycloudflare.com'))throw Error();$('address').value=url;txt('intro','Convite para '+target.host+'. Confirme abaixo.')}catch{error('Use um convite de internet válido.')}
  });
  return;
 }
 if(!/^(?:[a-f0-9]{48}|(?:[a-zA-Z0-9-]{1,20}\.)?[a-zA-Z0-9_-]{16})$/.test(localKey||invited||'')){
  status('Convite incompleto','Abra o link completo recebido ou inicie o Lume de novo.');return;
 }
 if(native?.interfaces&&localKey){
  for(const ip of await native.interfaces().catch(()=>[]))opt('route',ip,'Rede local · '+ip);
 }
 changeRole(!!localKey);show('start');
 if(invited&&!localKey){
  try{invitation(inviteUrl)}catch{return status('Convite inválido','Peça um novo link ao anfitrião.')}
  fetch('/summary').then(r=>r.json()).then(s=>{if(s){txt('title',s.name||'Sala privada');txt('intro',s.count+' de '+s.limit+' pessoas · '+(s.locked?'Sala trancada':s.mode==='approval'?'Entrada com aprovação':'Confirme para entrar'));txt('handoffTitle',(s.name||'Sala privada')+' · Convite')}}).catch(()=>{});
  // In a web browser the invitation hands over to the installed app. The
  // browser room stays available for people who cannot install it.
  if(!native&&!window.mobileLume){
   const app='lume://join/'+encodeURIComponent(inviteUrl);
   show('start',false);show('handoff');
   const releases='https://github.com/TauXLord/Lume/releases';
   // Chromium can skip a page without user interaction when going Back.
   // An origin-scoped timestamp lets the visitor reopen the original link.
   const marker='lume-download-until';
   let afterDownload=!!returning;
   try{afterDownload ||= Number(localStorage.getItem(marker))>Date.now()}catch{}
   const rememberDownload=()=>{
    try{localStorage.setItem(marker,String(Date.now()+15*60*1000))}catch{}
   };
   const flow=handoff({
    visible:()=>!document.hidden&&document.hasFocus()&&!$('handoff').hidden,
    open:()=>{location.href=app},
    download:()=>{
     // Restore the invitation on Back without putting its secret in a URL.
     rememberDownload();
     history.replaceState({lumeDownload:{key:invited,pin}},'',location.pathname);
     location.assign(releases);
    },
    count:n=>{show('redirect',n>0);txt('seconds',String(n))}
   });
   $('openApp').onclick=flow.retry;
   $('install').onclick=()=>{flow.stop();rememberDownload();window.open(releases,'_blank','noopener,noreferrer')};
   $('cancelRedirect').onclick=flow.stop;
   $('inBrowser').onclick=()=>{flow.stop();show('handoff',false);show('start')};
   document.addEventListener('visibilitychange',()=>{if(document.hidden)flow.stop()});
   window.addEventListener('blur',flow.stop);
   window.addEventListener('pagehide',flow.stop);
   window.addEventListener('pageshow',e=>{if(e.persisted)history.replaceState(null,'',location.pathname)});
   if(!afterDownload)flow.start();
   else txt('handoffText','Já instalou o Lume? Clique em Abrir no Lume para continuar.');
  }
 }
 if(native?.onJoin){
  const receive=url=>{
   if(joining||ws&&ws.readyState<2)return toast('Saia da sala antes de abrir outro convite.');
   try{const target=invitation(url);changeRole(false);$('address').value=url;txt('intro','Convite para '+target.host+'. Confirme a entrada abaixo.')}catch{error('Convite inválido.')}
  };
  native.onJoin(receive);const pending=await native.pending();if(pending)receive(pending);
 }
}
init().catch(()=>status('Falha ao iniciar','Feche e abra o Lume novamente.'));
