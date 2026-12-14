import { $, show, txt, panel, el } from './view.js';
import { prefs, save } from './settings.js';
import { stop } from './audio.js';

export function cameraControls(changed) {
  let stream,
    preview,
    version = 0;
  function cancel() {
    version++;
    stop(preview);
    preview = null;
    $('preview').srcObject = null;
    show('preview', false);
    $('publishVideo').disabled = true;
  }
  function close(notify = true) {
    cancel();
    stop(stream);
    stream = null;
    changed(null, notify);
  }
  async function list(value = '') {
    const request = version;
    const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === 'videoinput',
    );
    if (request !== version || !$('dialog').open || $('videoSetup').hidden) return;
    const select = $('videoInput');
    select.replaceChildren();
    const add = (key, label) => {
      const o = el('option', '', label);
      o.value = key;
      select.append(o);
    };
    add('user', 'Padrão / frontal');
    add('environment', 'Traseira');
    inputs.forEach((d, i) => {
      if (d.deviceId) add(d.deviceId, d.label || 'Câmera ' + (i + 1));
    });
    select.value = inputs.some(d => d.deviceId === value) && value ? value : 'user';
  }
  $('camera').onclick = async () => {
    cancel();
    txt('videoError', '');
    panel('videoSetup');
    show('stopVideo', !!stream);
    $('mirror').checked = prefs.mirror;
    $('preview').classList.toggle('mirror', prefs.mirror);
    for (const k of ['cameraHeight', 'cameraFPS']) $(k).value = prefs[k];
    try {
      await list();
    } catch {
      txt('videoError', 'Câmeras indisponíveis.');
    }
  };
  $('dialog').addEventListener('close', cancel);
  $('mirror').onchange = () => {
    prefs.mirror = $('mirror').checked;
    $('preview').classList.toggle('mirror', prefs.mirror);
    save();
  };
  for (const k of ['cameraHeight', 'cameraFPS', 'videoInput'])
    $(k).onchange = cancel;
  $('testVideo').onclick = async () => {
    cancel();
    const id = version;
    const source = $('videoInput').value;
    const selector = ['user', 'environment'].includes(source)
      ? { facingMode: { ideal: source } }
      : { deviceId: { exact: source } };
    const height = +$('cameraHeight').value,
      fps = +$('cameraFPS').value;
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: {
          ...selector,
          height: { ideal: height, max: height },
          frameRate: { ideal: fps, max: fps },
        },
        audio: false,
      });
      if (id !== version || !$('dialog').open || $('videoSetup').hidden) {
        stop(media);
        return;
      }
      preview = media;
      const track = media.getVideoTracks()[0];
      track.onended = () => {
        if (preview === media) cancel();
      };
      $('preview').srcObject = media;
      show('preview');
      $('publishVideo').disabled = false;
      txt('videoError', 'Prévia local. Confirme para enviar à sala.');
      await list(track.getSettings().deviceId).catch(() => {});
    } catch {
      if (id === version)
        txt(
          'videoError',
          'A câmera não abriu. Confira a permissão e o dispositivo selecionado.',
        );
    }
  };
  $('publishVideo').onclick = () => {
    if (!preview || preview.getVideoTracks()[0].readyState !== 'live') return;
    prefs.cameraHeight = +$('cameraHeight').value;
    prefs.cameraFPS = +$('cameraFPS').value;
    save();
    const old = stream;
    stream = preview;
    preview = null;
    const track = stream.getVideoTracks()[0];
    track.onended = () => {
      if (track === stream?.getVideoTracks()[0]) close();
    };
    changed(track, true);
    stop(old);
    $('dialog').close();
  };
  $('stopVideo').onclick = () => {
    close();
    $('dialog').close();
  };
  return close;
}
