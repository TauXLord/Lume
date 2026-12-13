import { $, txt, show, toast, panel } from './view.js';
import { prefs, save } from './settings.js';

export function updates() {
  const native = window.lume;
  if (!native?.onUpdate) return;
  show('versions');
  let manual = false;
  let busy = false;
  function lock(value) {
    busy = value;
    for (const id of ['channel', 'automatic', 'checkNow', 'download', 'installUpdate'])
      $(id).disabled = value;
  }
  function run(action) {
    if (busy) return;
    lock(true);
    action().catch(() => {
      manual = false;
      txt('updateStatus', 'A comunicação com o aplicativo falhou. Tente novamente.');
    }).finally(() => lock(false));
  }
  native.onUpdate((m) => {
    txt('updateStatus', m.text || 'Baixando… ' + m.percent + '%');
    if (m.notes !== undefined) txt('changes', m.notes);
    show('download', m.phase === 'found' || m.retry === 'download');
    show('installUpdate', m.phase === 'ready');
    show('downloadProgress', m.phase === 'progress');
    if (m.phase === 'progress') $('downloadProgress').value = m.percent;
    if (!manual && ['found', 'ready'].includes(m.phase)) toast(m.text);
    if (m.phase !== 'progress') manual = false;
  });
  $('channel').value = prefs.channel;
  $('channel').onchange = () => {
    prefs.channel = $('channel').value;
    save(true);
    check(true);
  };
  $('automatic').checked = prefs.autoUpdates;
  $('automatic').onchange = () => {
    prefs.autoUpdates = $('automatic').checked;
    save(true);
    if (prefs.autoUpdates) check(true);
  };
  function check(user = false) {
    run(() => {
      manual = user;
      txt('updateStatus', 'Consultando…');
      txt('changes', '');
      show('download', false);
      show('installUpdate', false);
      return native.check(prefs.channel, prefs.autoUpdates);
    });
  }
  $('versions').onclick = () => panel('updatePanel');
  $('checkNow').onclick = () => check(true);
  $('download').onclick = () => run(() => native.download());
  $('installUpdate').onclick = () => run(() => native.install());
  native.call(false);
  setTimeout(check, 3000);
  setInterval(check, 6 * 3600000);
}
