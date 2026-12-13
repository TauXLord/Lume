// App integration test for a dedicated build. Never shipped by the desktop package.
const {app}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const root=process.env.LUME_QA_DIR;
if(!root || !path.isAbsolute(root))throw Error('Supply an empty absolute directory for the test profile');
app.setPath('userData',root);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.once('browser-window-created',(_,win)=>{
 const wc=win.webContents;
 wc.on('console-message',m=>{if(m.level==='error'||m.level==='warning')console.log('RENDERER',m.message?.slice(0,250))});
 wc.on('did-fail-load',(_,code,msg)=>console.log('LOAD FAIL',code,msg));
 wc.on('preload-error',(_e,_file,error)=>console.log('PRELOAD',error.message));
 wc.once('did-finish-load',async()=>{
  try{
   const read=fn=>wc.executeJavaScript('('+String(fn)+')()');
   const assert=async fn=>{
    for(let i=0;i<80;i++){if(await read(fn))return;await delay(75)}
    throw Error('Timeout '+String(fn))
   };
   await assert(()=>window.lume&&!document.getElementById('start').hidden);
   win.setSize(1220,810);const shot=async name=>{const bmp=await wc.capturePage();if(!bmp.isEmpty())fs.writeFileSync(path.join(root,name+'.png'),bmp.toPNG())};
   await delay(250);await shot('home');
   console.log('Ready',await read(()=>[window.lume.platform,!!navigator.mediaDevices?.getDisplayMedia,!!window.RTCPeerConnection]));
   await read(()=>{document.getElementById('access').click();document.getElementById('loginUser').value='test-lume';document.getElementById('loginPassword').value='test-only-qa';document.getElementById('register').click()});
   await assert(()=>document.getElementById('myID').value.length===43&&document.getElementById('recoveryKey').value.length===48);
   await read(()=>document.getElementById('close').click());
   console.log('PASS account registration in Electron');
   // Keep a reference to the real WebSocket for the forced disconnect below.
   await read(()=>{window.WebSocket=class extends window.WebSocket{
    constructor(...args){super(...args);if(!window.hostQA||window.hostQA.readyState===3)window.hostQA=this}
   }});
   await read(()=>{document.querySelector('#name').value='Mila';document.querySelector('#route').value='local';document.querySelector('#online').click()});
   await assert(()=>document.querySelector('#roster .who strong')?.textContent.includes('Mila'));
   await read(()=>document.querySelector('#invite').click());
   await assert(()=>document.querySelector('#link').value.includes('#i='));
   await read(()=>{document.querySelector('#close').click();document.querySelector('#chatTab').click();document.querySelector('#message').value='Lume QA';document.querySelector('#compose button').click()});
   await assert(()=>document.querySelector('#messages div p')?.textContent==='Lume QA');
   await read(()=>{document.querySelector('#peopleTab').click();document.querySelector('#profile').click();document.querySelector('#note').value='Em jogo';document.querySelector('#presence').value='busy';document.querySelector('#saveProfile').click()});
   await assert(()=>document.querySelector('#roster .avatar i')?.className==='busy');
   await read(()=>{document.querySelector('#options').click();const s=document.querySelector('#preset');s.value='high';s.dispatchEvent(new Event('change'))});
   await assert(()=>document.querySelector('#fps').value==='60'&&document.querySelector('#resolution').value==='1080');
   await read(()=>{document.getElementById('effects').click();document.getElementById('allSounds').click();document.getElementById('soundBack').click()});
   await delay(350);
   await read(()=>document.querySelector('#save').click());
   await delay(400);await shot('room');
   const p=await read(()=>window.lume.load());if(p.note!=='Em jogo'||p.fps!==60||p.sounds.enabled!==false)throw Error('Preferências');
   await read(()=>{document.getElementById('options').click();document.getElementById('diagnose').click()});
   await assert(()=>document.getElementById('rawStats').textContent.includes('workingSetMiB'));
   await read(()=>document.getElementById('close').click());
   console.log('PASS stored sound settings and real process metrics');
   if(process.platform==='linux'){
    const measure=()=>{
     const metrics=app.getAppMetrics();
     let pss=0,ticks=0;
     for(const {pid} of metrics){
      const p='/proc/'+pid+'/';
      const t=fs.readFileSync(p+'stat','utf8').split(') ')[1].split(' ');
      ticks+=Number(t[11])+Number(t[12]);
      pss+=Number(fs.readFileSync(p+'smaps_rollup','utf8').match(/^Pss:\s+(\d+)/m)[1]);
     }
     return {count:metrics.length,pss,ticks,at:Date.now()};
    };
    try{const a=measure();await delay(3500);console.log('Desktop (PSS KiB, CPU ticks)',a,measure())}catch(e){console.log(e.message)}
   }
   await read(()=>{
    const url=new URL(document.querySelector('#link').value);
    const ws=window.guestQA=new WebSocket('ws://'+url.host+'/ws');
    ws.onopen=()=>ws.send(JSON.stringify({key:url.hash.slice(3),name:'Azul'}));
    ws.onmessage=e=>{
     const m=JSON.parse(e.data);
     if(m.t==='welcome')ws.send(JSON.stringify({t:'share',on:true}));
     if(m.t==='watch')window.requested=m.level;
    };
   });
   await assert(()=>!!document.querySelector('#queue button.primary'));
   await read(()=>document.querySelector('#queue button.primary').click());
   await assert(()=>document.querySelectorAll('#roster .who').length===2&&!!document.querySelector('#roster .watch'));
   await read(()=>document.querySelector('#roster .watch').click());
   await assert(()=>window.requested===2);
   await read(()=>document.querySelector('#roster .watch').click());
   await assert(()=>window.requested===0);
   await read(()=>window.guestQA.send(JSON.stringify({t:'leave'})));
   await assert(()=>document.querySelectorAll('#roster .who').length===1);
   console.log('PASS admission, subscribe, unsubscribe, guest leave');
   await read(()=>{window.oldSocket=window.hostQA;window.hostQA.close()});
   await assert(()=>document.querySelector('#headline').textContent.startsWith('Reconectando'));
   await assert(()=>window.hostQA!==window.oldSocket&&window.hostQA.readyState===1&&!document.querySelector('#room').hidden&&document.querySelector('#roster .avatar i')?.className==='busy');
   await read(()=>{document.querySelector('#chatTab').click();document.querySelector('#message').value='Retorno';document.querySelector('#compose button').click()});
   await assert(()=>document.querySelector('#messages div:last-child p')?.textContent==='Retorno');
   console.log('PASS automatic reconnection and chat');
   await read(()=>{document.querySelector('#leave').click();document.querySelector('#yes').click()});
   await assert(()=>!document.querySelector('#restart').hidden);
   console.log('PASS native UI');app.quit();
  }catch(e){console.error(e.message);app.exit(1)}
 });
});
setTimeout(()=>{console.error('FAIL timeout');app.exit(1)},24000);
