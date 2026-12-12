import { $, txt, show, toast, panel } from './view.js';
import { prefs, save } from './settings.js';
export function updates() {
  const native = window.lume;
  if (!native) return;
  show('versions');
  let manual = false;
  native.onUpdate((m) => {
    txt('updateStatus', m.text || 'Baixando… ' + m.percent + '%');
    if (m.notes !== undefined) txt('changes', m.notes);
    show('download', m.phase === 'found' && m.signed);
    show('installUpdate', m.phase === 'ready');
    show('downloadProgress', m.phase === 'progress');
    if (m.phase === 'progress') $('downloadProgress').value = m.percent;
    if (!manual && ['found', 'ready'].includes(m.phase)) toast(m.text);
    if (m.phase !== 'progress') manual = false;
  });
  $('channel').value = prefs.channel;
  $('automatic').checked = prefs.autoUpdates;
  $('channel').onchange = () => {
    prefs.channel = $('channel').value;
    save(true);
    show('download', false);
  };
  $('automatic').onchange = () => {
    prefs.autoUpdates = $('automatic').checked;
    save(true);
  };
  const check = () =>
    native
      .check(prefs.channel, prefs.autoUpdates)
      .catch(() => txt('updateStatus', 'Falha ao consultar o GitHub.'));
  $('versions').onclick = () => panel('updatePanel');
  $('checkNow').onclick = () => {
    manual = true;
    txt('updateStatus', 'Consultando…');
    check();
  };
  $('download').onclick = () => native.download();
  $('installUpdate').onclick = () => native.install();
  native.call(false);
  setTimeout(check, 3000);
  setInterval(check, 6 * 3600000);
}
