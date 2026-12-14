import { $, txt, show, toast, panel } from './view.js';
import { prefs, save } from './settings.js';

export function updates() {
  const native = window.lume;
  if (!native?.onUpdate) return;
  show('versions');
  txt('installedVersion', native.version);
  let busy = false, manual = false;
  function lock(value) {
    busy = value;
    for (const id of ['automatic','checkNow','download','installUpdate']) $(id).disabled = value;
  }
  async function run(action, message) {
    if (busy) return;
    lock(true);
    txt('updateStatus',message);
    try { await action(); }
    catch { txt('updateStatus','O aplicativo não respondeu. Tente novamente.'); }
    finally { lock(false); manual=false; }
  }
  native.onUpdate(m => {
    txt('updateStatus',m.text || 'Baixando… ' + m.percent + '%');
    if (m.version || m.phase === 'idle') {
      txt('targetVersion', m.version || '');
      show('targetBox',!!m.version);
    }
    if (m.notes !== undefined || m.phase === 'idle') {
      txt('changes',m.notes || '');
      show('news',!!m.notes);
    }
    show('download',m.phase === 'found' || m.retry === 'download');
    show('installUpdate',m.phase === 'ready');
    show('downloadProgress',m.phase === 'progress');
    if (m.phase === 'progress') $('downloadProgress').value=m.percent;
    if (!manual && ['found','ready'].includes(m.phase)) toast(m.text);
  });
  $('automatic').checked=prefs.autoUpdates;
  $('automatic').onchange=()=>{
    prefs.autoUpdates=$('automatic').checked;
    save(true);
    if(prefs.autoUpdates)check(true);
  };
  function check(user=false) {
    if(busy)return;
    manual=user;
    run(()=>native.check(prefs.autoUpdates),'Verificando atualizações…');
  }
  $('versions').onclick=()=>panel('updatePanel');
  $('checkNow').onclick=()=>check(true);
  $('download').onclick=()=>run(()=>native.download(),'Baixando e verificando a assinatura…');
  $('installUpdate').onclick=()=>run(()=>native.install(),'Preparando a instalação…');
  native.call(false);
  setTimeout(check,3000);
  setInterval(check,6*3600000);
}
