const defaults={
 previewMode:'off',discord:false,discordCount:false,
 user:'',name:'',avatar:'',status:'online',note:'',performance:'balance',height:720,fps:30,bitrate:0,lowData:false,cameraHeight:720,cameraFPS:30,mirror:true,
 input:'',output:'',calls:90,streams:80,gain:100,gate:0,echo:true,noise:true,autoGain:true,
 bio:"",private:false,hideDevice:false,autoUpdates:false,notifications:false,sounds:{},motion:"full",people:{}
};
export const prefs=structuredClone(defaults);
export async function load(){
 try{
 const obj=window.lume?.prefs?await window.lume.load():JSON.parse(localStorage.getItem('lume-v2')||'{}');
 for(const key of Object.keys(defaults))if(typeof obj?.[key]===typeof defaults[key]&&obj[key]!=null)prefs[key]=obj[key];
 }catch{}
 // Older or partially written preferences must not break the audio controls.
 const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 for(const k of ['people','sounds'])if(!object(prefs[k]))prefs[k]={};
 for(const key of Object.keys(prefs.people)){
  const item=prefs.people[key];
  if(!object(item)||!key.startsWith('@')){delete prefs.people[key];continue}
  for(const k of ['voice','stream']){
   if(!Number.isFinite(item[k]))item[k]=100;
   item[k]=Math.max(0,Math.min(100,item[k]));
  }
 }
 for(const k of ['calls','streams','gain','gate','bitrate']){
  prefs[k]=Math.max(0,Math.min(k==='gain'?180:100,prefs[k]));
 }
 if(!['off','blur','show'].includes(prefs.previewMode))prefs.previewMode='off';
 if(![0,480,720,1080,1440,2160].includes(prefs.height))prefs.height=defaults.height;
 if(![15,24,30,60,120].includes(prefs.fps))prefs.fps=defaults.fps;
 prefs.avatar=/^data:image\/jpeg;base64,[A-Za-z0-9+/=]{1,12265}$/.test(prefs.avatar)?prefs.avatar:'';
}
export function person(key){
 if(!Object.hasOwn(prefs.people,'@'+key)){
  if(Object.keys(prefs.people).length>=150)delete prefs.people[Object.keys(prefs.people)[0]];
  prefs.people['@'+key]={voice:100,stream:100,muteVoice:false,muteStream:false};
 }
 return prefs.people['@'+key];
}
let timer;
export function save(immediate=false){
 clearTimeout(timer);
 const write=()=>{try{
 if(window.lume?.prefs)window.lume.save(prefs).catch(()=>window.dispatchEvent(new Event('storagefail')));
 else localStorage.setItem('lume-v2',JSON.stringify(prefs));
 }catch{window.dispatchEvent(new Event('storagefail'))}};
 if(immediate)write();else timer=setTimeout(write,180);
}
export function profile(){
 const {user,name,status,note,avatar}=prefs;return {t:'profile',user,name,status,note,avatar};
}
export function code(url){return 'L2-'+btoa(url).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')}
export function invitation(raw){
 let s=raw.trim();
 if(s.startsWith('lume://join/'))s=decodeURIComponent(s.slice(12));
 if(s.startsWith('L2-'))s=atob(s.slice(3).replaceAll('-','+').replaceAll('_','/'));
 const u=new URL(s);
 if(u.username||u.password||u.search||u.pathname!=='/'||s.length>420)throw Error('Link inválido.');
 const match=/^#i=([0-9a-f]{48}|(?:[a-zA-Z0-9-]{1,20}\.)?[a-zA-Z0-9_-]{16})(?:&p=([0-9a-f]{64}))?$/.exec(u.hash);
 if(!match)throw Error('Convite incompleto. Copie também o trecho após #.');
 const cloud=u.protocol==='https:'&&/^[a-z0-9-]+\.trycloudflare\.com$/.test(u.hostname)&&!u.port&&!match[2];
 const local=u.hostname==='127.0.0.1'&&u.protocol==='http:'&&Number(u.port)>=1024&&!match[2];
 const lan=u.protocol==='https:'&&Number(u.port)>=1024&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)\d/.test(u.hostname)&&/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)&&match[2];
 if(!cloud&&!local&&!lan)throw Error('Endereço de convite não permitido.');
 return {origin:u.origin,key:match[1],pin:match[2],host:u.hostname};
}
export async function thumbnail(file){
 if(!file||file.size>5*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('Use JPG, PNG ou WebP até 5 MB.');
 const img=await createImageBitmap(file);
 if(!img.width||!img.height||img.width*img.height>32000000){img.close();throw Error('Imagem grande demais.')}
 const size=Math.min(img.width,img.height),c=document.createElement('canvas');c.width=c.height=88;
 c.getContext('2d').drawImage(img,(img.width-size)/2,(img.height-size)/2,size,size,0,0,88,88);
 img.close();const encoded=c.toDataURL('image/jpeg',.72);
 if(encoded.length>12288)throw Error('Escolha uma foto mais simples.');
 return encoded;
}
