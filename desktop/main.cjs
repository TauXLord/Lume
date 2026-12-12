'use strict';
const {safeStorage,app,BrowserWindow,session,ipcMain,dialog,desktopCapturer,systemPreferences,Menu}=require('electron');
const {spawn}=require('node:child_process');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {randomUUID,X509Certificate}=require('node:crypto');
const streams=require('./streams.cjs');
app.enableSandbox();
app.setName('Lume');
const win32=process.platform==='win32',mac=process.platform==='darwin';
const root=app.isPackaged?process.resourcesPath:path.join(__dirname,'runtime');
const exe=path.join(root,'bin','lume'+(win32?'.exe':''));
let audioTicket, audioEpoch=0, sourceRequest=0, soundRequest=0;
let win,core,base='',lan=null,pick=null,choices=[],playing=[],jobs=new Map();
const ipOK=x=>require('node:net').isIPv4(x)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x);
function stop(){audioEpoch++;sourceRequest++;soundRequest++;audioTicket=null;for(const list of jobs.values())for(const close of list)close();jobs.clear();playing=[];pick=null;choices=[]}
function end(){stop();core?.stdin?.end();core=null}
function local(url){try{return new URL(url).origin===base}catch{return false}}
function trusted(wc){return !!win&&!win.isDestroyed()&&wc===win.webContents&&local(wc.getURL())}
function handle(key,fn){
 ipcMain.handle('lume:'+key,(e,...args)=>{
  if(!trusted(e.sender)||!e.senderFrame||e.senderFrame!==win.webContents.mainFrame||!local(e.senderFrame.url))throw Error('Origem recusada');
  return fn(...args);
 });
}
let pending=process.argv.find(a=>a.startsWith('lume://join/')&&a.length<700);
function invite(url){
 if(!url?.startsWith('lume://join/')||url.length>=700)return;
 if(win&&!win.isDestroyed()&&trusted(win.webContents)&&!win.webContents.isLoading()){
  win.show();win.focus();win.webContents.send('join',url);
 }else pending=url;
}
app.on('open-url',(event,url)=>{event.preventDefault();invite(url)});
app.on('second-instance',(_,argv)=>invite(argv.find(a=>a.startsWith('lume://join/'))));
function register(){
 require('./updater.cjs').register({app,shell:require('electron').shell,dialog,handle,window:()=>win});
 handle('pending',()=>{const value=pending;pending=null;return value});
 const directory=process.env.LUME_DIRECTORY||'';
 const vault=path.join(app.getPath('userData'),'sessao-v3');
 const available=()=>safeStorage.isEncryptionAvailable()&&
    (process.platform!=='linux'||!['basic_text','unknown'].includes(safeStorage.getSelectedStorageBackend()));
 handle('directory',()=>directory?new URL(directory).origin:'');
 handle('remote',async data=>{
  if(!directory||!/^https:\/\//.test(directory))throw Error('Diretório HTTPS indisponível');
  const res=await fetch(new URL('/account',directory),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!res.ok)throw Error('Diretório indisponível');
  return res.json();
 });
 handle('vault',token=>{
  if(token===null){fs.rmSync(vault,{force:true});return}
  if(!available())return false;
  if(token===undefined){
   try{const data=JSON.parse(safeStorage.decryptString(fs.readFileSync(vault)));return data.directory===directory?data.token:null}catch{return null}
  }
  if(!/^[a-f0-9]{48}$/.test(token))return false;
  const tmp=vault+'.'+randomUUID();
  fs.writeFileSync(tmp,safeStorage.encryptString(JSON.stringify({token,directory})),{mode:0o600,flag:'wx'});
  fs.renameSync(tmp,vault);return true;
 });
 const file=path.join(app.getPath('userData'),'ajustes-v2.json');
 handle('metrics',()=>{
  const entries=app.getAppMetrics();
  return {os:process.platform,arch:process.arch,version:app.getVersion(),uptime:Math.floor(process.uptime()),
   cpuPercent:entries.reduce((n,p)=>n+p.cpu.percentCPUUsage,0),
   workingSetMiB:Math.round(entries.reduce((n,p)=>n+p.memory.workingSetSize,0)/1024)};
 });
 handle('load',()=>{try{if(fs.statSync(file).size<131072)return JSON.parse(fs.readFileSync(file,'utf8'))}catch{}return {}});
 handle('save',obj=>{
  const data=JSON.stringify(obj);if(!data||Buffer.byteLength(data)>130000)throw Error('Preferências muito grandes');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp=file+'.'+randomUUID();
  fs.writeFileSync(tmp,data,{mode:0o600,flag:'wx'});fs.renameSync(tmp,file);
 });
 handle('interfaces',()=>{
  try{return [...new Set(Object.values(os.networkInterfaces()).flat().filter(x=>!x.internal&&ipOK(x.address)).map(x=>x.address))]}catch{return []}
 });
 handle('pin',(host,hash)=>{
  if(!ipOK(host)||!/^[a-f0-9]{64}$/.test(hash))throw Error('Identidade local inválida');
  lan={host,hash};return true;
 });
 handle('sources',async()=>{
  const request=++sourceRequest;choices=[];pick=null;
  const enumerate=types=>desktopCapturer.getSources({types,thumbnailSize:{width:190,height:108},fetchWindowIcons:false});
  // Some X11 servers return an empty combined list. Query the two backends in
  // sequence there only. Keep a single system portal prompt under Wayland.
  const x11=process.platform==='linux'&&process.env.DISPLAY&&!process.env.WAYLAND_DISPLAY&&process.env.XDG_SESSION_TYPE!=='wayland';
  const sources=x11?await enumerate(['screen']).catch(()=>[]):await enumerate(['screen','window']);
  if(x11&&request===sourceRequest)sources.push(...await enumerate(['window']).catch(()=>[]));
  if(request!==sourceRequest||!win||win.isDestroyed())return [];
  choices=sources.filter(x=>x.id!==win.getMediaSourceId()).map(src=>({src,key:randomUUID()}));
  return choices.map(({src:x,key})=>({index:key,name:x.name,thumb:x.thumbnail.isEmpty()?'':x.thumbnail.toDataURL()}));
 });
 handle('sessions',async()=>{
  const request=++soundRequest;playing=[];
  const active=await streams.sessions(exe);
  if(request!==soundRequest)return [];
  playing=active;
  return playing.map(({id,label})=>({id,label}));
 });
 handle('arm',async(index,mode,ids=[])=>{
  const src=choices.find(x=>x.key===index)?.src;
  if(!src||!Array.isArray(ids)||ids.length>16||!ids.every(Number.isSafeInteger)||!['none','system','mix','exclude','device'].includes(mode))return false;
  if(mode==='system'&&!win32&&!mac)return false;
  if(['mix','exclude'].includes(mode)){
   if(!ids.length||new Set(ids).size!==ids.length)return false;
   if(mode==='exclude'&&(!win32||ids.length!==1))return false;
   const whole=process.platform==='linux'&&mode==='mix'&&ids.length===1&&ids[0]===-2;
   if(!whole&&ids.some(id=>!(id===-1&&mode==='exclude')&&!playing.some(p=>p.id===id)))return false;
  }
  pick={src,mode,ids,until:Date.now()+15000};choices=[];return true;
 });
 handle('stopMix',id=>{for(const close of jobs.get(id)||[])close();jobs.delete(id)});
 handle('audio',async(ids,mode,group)=>{
  const ticket=audioTicket;audioTicket=null;
  if(typeof group!=='string'||group.length!==36||jobs.size>=2||jobs.has(group)||!ticket||mode!==ticket.mode||Date.now()>ticket.until||!Array.isArray(ids)||ids.length!==ticket.ids.length||ids.some((n,i)=>n!==ticket.ids[i]))throw Error('Seleção expirada');
  const generation=audioEpoch;
  const whole=process.platform==='linux'&&mode==='mix'&&ids.length===1&&ids[0]===-2;
  const monitor=whole?await streams.monitor():null;
  const allowed=whole?[]:await streams.sessions(exe);
  if(generation!==audioEpoch)throw Error('Cancelado');
  const items=[...new Set(ids)].map(id=>{
   if(whole)return monitor;
   if(id===-1&&mode==='exclude'&&win32)return {id:process.pid};
   const item=allowed.find(x=>x.id===id&&playing.some(p=>p.id===x.id&&p.label===x.label));
   if(!item)throw Error('O aplicativo de áudio foi fechado');
   return item;
  });
  if(mode==='exclude'&&(!win32||items.length!==1))throw Error('Exclusão indisponível');
  const tell=(id,data)=>{if(generation===audioEpoch&&win&&!win.isDestroyed())win.webContents.send('pcm',group,id,data)};
  jobs.set(group,items.map(x=>streams.open(exe,x,mode==='exclude',tell,id=>tell(id,null))));
 });
 handle('indicator',(screen,mic,camera)=>{
  const label=(screen==='sound'?' • TELA COM ÁUDIO':screen?' • TELA SEM ÁUDIO':'')+(mic?' • MICROFONE LIGADO':'')+(camera?' • CÂMERA LIGADA':'');
  win.setTitle('Lume'+label);
  if(process.platform!=='linux')win.setProgressBar(screen?1:-1);
 });
 handle('stop',stop);
 handle('restart',()=>{setImmediate(()=>{end();boot().catch(fatal)})});
}
function configure(s){
 s.setPermissionCheckHandler((wc,p,origin)=>trusted(wc)&&local(origin)&&['media','display-capture','speaker-selection','clipboard-sanitized-write','fullscreen','local-network','local-network-access','loopback-network'].includes(p));
 s.setPermissionRequestHandler(async(wc,p,done,d)=>{
  if(!trusted(wc)||d.isMainFrame===false||d.requestingUrl&&!local(d.requestingUrl))return done(false);
  if(p==='media'){
   const camera=d.mediaTypes?.includes('video');if(d.mediaTypes?.length!==1||(!camera&&!d.mediaTypes.includes('audio')))return done(false);
   try{
    const {response}=await dialog.showMessageBox(win,{type:'question',title:'Lume',message:camera?'Permitir a câmera para prévia?':'Permitir a entrada de áudio selecionada?',detail:camera?'O vídeo só será enviado depois da confirmação.':'O som será enviado à sala enquanto a captura estiver ligada.',buttons:['Cancelar',camera?'Permitir vídeo':'Permitir áudio'],defaultId:0,cancelId:0});
    if(response!==1)return done(false);
    if(mac)return done(await systemPreferences.askForMediaAccess(camera?'camera':'microphone'));
    return done(true);
   }catch{return done(false)}
  }
  done(['display-capture','speaker-selection','clipboard-sanitized-write','fullscreen','local-network','local-network-access','loopback-network'].includes(p));
 });
 s.setDisplayMediaRequestHandler((r,reply)=>{
  const ticket=pick;pick=null;
  if(!ticket||Date.now()>ticket.until||!r.videoRequested||!r.userGesture||r.frame!==win.webContents.mainFrame||!local(r.securityOrigin))return reply({});
  if(['mix','exclude'].includes(ticket.mode))audioTicket={mode:ticket.mode,ids:ticket.ids,until:Date.now()+20000};
  reply(ticket.mode==='system'&&r.audioRequested?{video:ticket.src,audio:'loopback'}:{video:ticket.src});
 });
 s.setCertificateVerifyProc((request,done)=>{
  if(lan&&lan.host===request.hostname){
   try{
    const sha=new X509Certificate(request.certificate.data).fingerprint256.replaceAll(':','').toLowerCase();
    return done(sha===lan.hash?0:-2);
   }catch{return done(-2)}
  }
  done(-3);
 });
 s.on('will-download',e=>e.preventDefault());
}
async function boot(){
 base='';lan=null;stop();
 const proc=spawn(exe,['--desktop','--no-open'],{env:{...process.env,LUME_DATA:process.env.LUME_DATA||path.join(app.getPath('userData'),'dados')},windowsHide:true,stdio:['pipe','pipe','ignore']});
 core=proc;
 proc.stdin.on('error',()=>{});
 const url=await new Promise((resolve,reject)=>{
  let line='';const timer=setTimeout(()=>reject(Error('Tempo esgotado')),12000);
  proc.on('error',reject);
  proc.stdout.on('data',b=>{line=(line+b).slice(-1800);const m=line.match(/http:\/\/127\.0\.0\.1:\d+\/#h=[a-f0-9]{48}/);if(m){clearTimeout(timer);resolve(m[0])}});
 });
 if(proc!==core)return;
 base=new URL(url).origin;
 await win.loadURL(url);
}
function fatal(){dialog.showErrorBox('Lume','Não foi possível iniciar o núcleo local. Confira a instalação e abra o Lume novamente.');app.quit()}
if(app.isPackaged&&!app.requestSingleInstanceLock())app.quit();
else app.whenReady().then(async()=>{
 if(app.isPackaged)app.setAsDefaultProtocolClient('lume');
 Menu.setApplicationMenu(null);register();
 const s=session.fromPartition('lume-'+randomUUID());configure(s);
 win=new BrowserWindow({width:1220,height:810,minWidth:740,minHeight:540,backgroundColor:'#090d16',title:'Lume',autoHideMenuBar:true,icon:path.join(__dirname,'icon.png'),webPreferences:{additionalArguments:process.platform==='linux'||(win32&&Number(os.release().split('.')[2])>=20348)?['--lume-process-audio']:[],preload:path.join(__dirname,'preload.cjs'),session:s,sandbox:true,nodeIntegration:false,contextIsolation:true,webSecurity:true,devTools:!app.isPackaged,spellcheck:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 for(const k of ['will-navigate','will-attach-webview','will-redirect','page-title-updated'])win.webContents.on(k,e=>e.preventDefault());
 win.webContents.on('did-start-navigation',(_e,d)=>{if(d.isMainFrame&&!d.isSameDocument)stop()});
 win.webContents.on('render-process-gone',()=>{end();app.quit()});
 win.on('closed',()=>{end();app.quit()});
 await boot();
}).catch(fatal);
app.on('before-quit',end);
