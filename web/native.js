// Bridge to the Lume core on this computer. Only the host page receives the
// private key, and the core checks every request. Returns null in a guest page.
export function connect(key){
 if(!/^[a-f0-9]{48}$/.test(key||'')||location.protocol!=='http:'||location.hostname!=='127.0.0.1')return Promise.resolve(null);
 return new Promise(resolve=>{
  let ws;try{ws=new WebSocket('ws://'+location.host+'/native')}catch{return resolve(null)}
  ws.binaryType='arraybuffer';
  const waiting=new Map();let seq=0,pcm=null;
  const timer=setTimeout(()=>{ws.close();resolve(null)},6000);
  const call=(op,args)=>new Promise((ok,fail)=>{
   if(ws.readyState!==WebSocket.OPEN)return fail(Error('O Lume foi encerrado.'));
   const id=++seq;waiting.set(id,{ok,fail});ws.send(JSON.stringify(args===undefined?{id,op}:{id,op,args}));
  });
  ws.onopen=()=>ws.send(JSON.stringify({key}));
  ws.onmessage=({data})=>{
   if(typeof data!=='string'){
    // [i32 source][u32 0][f32 stereo samples]
    if(pcm&&data.byteLength>8)pcm(new Int32Array(data,0,1)[0],data);
    return;
   }
   let m;try{m=JSON.parse(data)}catch{return}
   if(m.t==='ready'){clearTimeout(timer);resolve(api(m));return}
   if(m.t==='ended'){pcm?.(m.id,null);return}
   const p=waiting.get(m.id);if(!p)return;
   waiting.delete(m.id);if(m.ok)p.ok(m.value);else p.fail(Error(m.error||'Falha no Lume.'));
  };
  ws.onclose=()=>{
   clearTimeout(timer);resolve(null);
   for(const p of waiting.values())p.fail(Error('O Lume foi encerrado.'));waiting.clear();
  };
  function api(m){
   return {
    platform:m.platform,shell:m.shell,processAudio:!!m.processAudio,canRestart:!!m.restart,prefs:!!m.prefs,
    load:()=>call('load'),save:obj=>call('save',obj),interfaces:()=>call('interfaces'),
    sessions:()=>call('sessions'),audio:(ids,mode)=>call('audio',{ids,mode}),stop:()=>call('stop'),
    indicator:(screen,mic)=>call('indicator',{screen,mic}),restart:()=>call('restart'),
    relay:(origin,pin)=>call('relay',{origin,pin}),
    pcm(fn){pcm=fn||null}
   };
  }
 });
}
