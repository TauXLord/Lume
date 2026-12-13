// Compiled only in the disposable QA build, never in the distributed archive.
(() => {
  const key = new URLSearchParams(location.hash.slice(1)).get('h');
  const report = stage => fetch('/desktop/test', {
    method:'POST', headers:{'X-Lume':key,'Content-Type':'application/json'},
    body: JSON.stringify(stage),
  });
  addEventListener('DOMContentLoaded',async () => {
    const $ = id => document.getElementById(id);
    const wait = async f => {
      for (let i=0;i<200;i++) {
        if (f()) return;
        await new Promise(r=>setTimeout(r,60));
      }
      throw Error();
    };
    let stage='bridge';
    try {
      if(!window.lume?.nativeShell) throw Error();
      stage='wasm';
      const dsp=window.lume.media.make();
      if(dsp.voice(10,0)!==0) throw Error();
      stage='webrtc';
      const pc=new RTCPeerConnection({iceServers:[]});
      pc.addTransceiver('audio');pc.addTransceiver('video');
      await pc.createOffer();pc.close();
      stage='lobby';
      await wait(()=>!$('start').hidden);
      stage='room';
      $('name').value='Teste Native';
      $('route').value='local';
      $('online').click();
      await wait(()=>!$('room').hidden && document.querySelector('#roster .who'));
      stage='settings';
      if((await window.lume.load()).name!=='Teste Native') throw Error();
      stage='chat';
      $('chatTab').click();
      $('message').value='teste local';
      document.querySelector('#compose button').click();
      await wait(()=>document.querySelector('#messages div p')?.textContent==='teste local');
      await report('pass');
    } catch { await report(stage); }
  });
})();
