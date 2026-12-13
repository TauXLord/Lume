// Loaded only in the disposable copy of the previous version in CI.
const {app} = require('electron');
const root = process.env.LUME_QA_DIR;
if (!root || process.env.GITHUB_ACTIONS !== 'true') throw Error('CI only');
app.setPath('userData',root);
app.once('browser-window-created',(_,win) => {
  win.webContents.once('did-finish-load',async () => {
    const ok = await win.webContents.executeJavaScript('('+String(room)+')()');
    if (ok) require('node:fs').writeFileSync(require('node:path').join(root,'native/result'),'pass');
  });
});
async function room(){
  const $ = id => document.getElementById(id);
  async function wait(f){
    for(let i=0;i<200;i++){
      if(f())return;
      await new Promise(r=>setTimeout(r,60));
    }
    throw Error('Timeout');
  }
  const pc = new RTCPeerConnection({iceServers:[]});
  pc.addTransceiver('audio');pc.addTransceiver('video');
  await pc.createOffer();pc.close();
  await wait(()=>!$('start').hidden);
  $('name').value='Teste Native';
  $('route').value='local';
  $('online').click();
  await wait(()=>!$('room').hidden && document.querySelector('#roster .who'));
  if((await window.lume.load()).name!=='Teste Native')return false;
  $('chatTab').click();
  $('message').value='teste local';
  document.querySelector('#compose button').click();
  await wait(()=>document.querySelector('#messages div p')?.textContent==='teste local');
  return true;
}
