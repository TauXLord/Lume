// Bridge to the Lume core on this computer. Only the host page receives the
// private key, and the core checks every request. Returns null in a guest page.
export function connect(key){
 if(!/^[a-f0-9]{48}$/.test(key||'')||location.protocol!=='http:'||location.hostname!=='127.0.0.1')return Promise.resolve(null);
 return new Promise(resolve=>{
  let ws;try{ws=new WebSocket('ws://'+location.host+'/native')}catch{return resolve(null)}
  ws.binaryType='arraybuffer';
  const waiting=new Map(),groups=new Map(),receivers=new Map(),listeners={update:[],join:[]};
  let seq=0;
  const timer=setTimeout(()=>{ws.close();resolve(null)},6000);
  const call=(op,args)=>new Promise((ok,fail)=>{
   if(ws.readyState!==WebSocket.OPEN)return fail(Error('O Lume foi encerrado.'));
   const id=++seq;waiting.set(id,{ok,fail});ws.send(JSON.stringify(args===undefined?{id,op}:{id,op,args}));
  });
  const deliver=(n,id,data)=>receivers.get(groups.get(n))?.(id,data);
  ws.onopen=()=>ws.send(JSON.stringify({key}));
  ws.onmessage=({data})=>{
   if(typeof data!=='string'){
    // [i32 source][u32 mix group][f32 stereo samples]
    if(data.byteLength>8){const h=new DataView(data);deliver(h.getUint32(4,true),h.getInt32(0,true),data)}
    return;
   }
   let m;try{m=JSON.parse(data)}catch{return}
   if(m.t==='ready'){clearTimeout(timer);resolve(api(m));return}
   if(m.t==='ended'){deliver(m.group,m.id,null);return}
   if(m.t==='event'){for(const fn of listeners[m.event?.kind]||[])fn(m.event);return}
   const p=waiting.get(m.id);if(!p)return;
   waiting.delete(m.id);if(m.ok)p.ok(m.value);else p.fail(Error(m.error||'Falha no Lume.'));
  };
  ws.onclose=()=>{
   clearTimeout(timer);resolve(null);
   for(const p of waiting.values())p.fail(Error('O Lume foi encerrado.'));waiting.clear();
  };
  function api(m){
   const has=f=>(m.features||[]).includes(f);
   const lume={
    platform:m.platform,shell:m.shell,version:m.version,processAudio:!!m.processAudio,canRestart:!!m.restart,prefs:!!m.prefs,
    load:()=>call('load'),save:obj=>call('save',obj),interfaces:()=>call('interfaces'),
    sessions:()=>call('sessions'),stop:()=>call('stop'),
    async audio(ids,mode,group,window){const n=await call('audio',window?{ids,mode,window}:{ids,mode});groups.set(n,group)},
    async stopMix(group){
     for(const [n,g] of groups)if(g===group){groups.delete(n);await call('stopMix',{group:n})}
    },
    pcm(group,fn){if(fn)receivers.set(group,fn);else receivers.delete(group)},
    indicator:(screen,mic,camera)=>call('indicator',{screen,mic,camera}),restart:()=>call('restart'),
    relay:(origin,pin)=>call('relay',{origin,pin}),
    metrics:()=>call('metrics'),
    discordId:m.discordId,discord:activity=>call('discord',activity),discordStatus:()=>call('discordStatus'),
    directory:async()=>m.directory||'',
    remote:body=>call('remote',body),
   };
   // Saved sign-in in the system keychain. undefined reads, null removes.
   if(has('browserCapture')){
    if(window.lumeMacWindow)lume.browserCapture=()=>call('browserCapture');
    else lume.shell='browser';
   }
   if(has('dataFolder'))lume.openData=()=>call('openData');
   if(has('vault'))lume.vault=token=>call('vault',token===undefined?{op:'read'}:token===null?{op:'remove'}:{op:'write',token});
   if(has('updates'))Object.assign(lume,{
    check:automatic=>call('check',{automatic}),download:()=>call('download'),install:()=>call('install'),
    call:active=>call('inCall',{active:active!==false}),
    onUpdate(fn){listeners.update.push(fn)},
   });
   if(has('join'))Object.assign(lume,{
    pending:()=>call('pending'),
    onJoin(fn){listeners.join.push(e=>fn(e.url))},
   });
   return lume;
  }
 });
}
