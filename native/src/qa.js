// Compiled only in the disposable QA build, never in the distributed archive.
(() => {
  if (location.protocol!=='http:') return;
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
    document.title='QA:'+stage;
    try {
      if(!window.lume?.nativeShell) throw Error();
      stage='wasm';document.title='QA:'+stage;
      const dsp=window.lume.media.make();
      if(dsp.voice(10,0)!==0) throw Error();
      stage='webrtc';document.title='QA:'+stage;
      const av=await window.lume.rtcReady();
      if (!av && window.lume.platform!=='linux') throw Error();
      stage='lobby';document.title='QA:'+stage;
      await wait(()=>!$('start').hidden);
      if (!av && !['camera','mic','sound','share'].every(id=>$(id).hidden)) throw Error();
      const task='__TASK__';
      let id;
      if (task!=='bench') {
        stage=task;document.title='QA:'+stage;
        $('access').click();
        $('loginUser').value='lume-native-test';
        $('loginPassword').value='test-only-qa';
        $(task).click();
        await wait(()=>$('myID').value.length===43);
        id=$('myID').value;
        $('close').click();
      }
      stage='room';document.title='QA:'+stage;
      $('name').value='Teste Native';
      $('route').value='local';
      $('online').click();
      await wait(()=>!$('room').hidden && document.querySelector('#roster .who'));
      stage='settings';document.title='QA:'+stage;
      if((await window.lume.load()).name!=='Teste Native') throw Error();
      stage='chat';document.title='QA:'+stage;
      $('chatTab').click();
      $('message').value='teste local';
      document.querySelector('#compose button').click();
      await wait(()=>document.querySelector('#messages div p')?.textContent==='teste local');
      if (task!=='bench') {
        stage='leave';document.title='QA:'+stage;
        $('leave').click();
        $('yes').click();
        await wait(()=>!$('restart').hidden);
      }
      await report(id ? (av ? 'pass ' : 'chat-only ')+id : 'pass');
    } catch { await report(stage); }
  });
})();
