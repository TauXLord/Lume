import { $, show, txt, panel, el } from './view.js';
import { prefs, save } from './settings.js';
import { stop } from './audio.js';

export function cameraControls(changed) {
  let stream,
    preview,
    pending,
    version = 0;
  function cancel() {
    version++;
    pending?.abort();
    pending = null;
    $('testVideo').disabled = false;
    txt('videoError','');
    show('cameraSettings',false);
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
    const devices = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []);
    const inputs = (devices || []).filter(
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
    add('user', window.mobileLume ? 'Frontal' : 'Padrão / frontal');
    add('environment', 'Traseira');
    if (!$("compatCamera").checked) inputs.forEach((d, i) => {
      if (d.deviceId) add(d.deviceId, d.label || 'Câmera ' + (i + 1));
    });
    select.value = value === 'environment' || (value && [...select.options].some(o => o.value === value)) ? value : 'user';
  }
  $('camera').onclick = async () => {
    cancel();
    txt('videoError', '');
    panel('videoSetup');
    if (window.mobileLume) txt('videoLabel','Câmera');
    show('cameraSettings',false);
    show('compatLabel',!!window.mobileLume?.camera);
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
  $('cameraSettings').onclick = () => window.mobileLume.cameraSettings()
    .catch(e => txt('videoError', e.message));
  $('compatCamera').onchange = () => {
    cancel();
    const compat = $('compatCamera').checked;
    $('cameraFPS').disabled = $('cameraHeight').disabled = compat;
    list($('videoInput').value);
  };
  $('testVideo').onclick = async () => {
    cancel();
    const id = version;
    const mobile = window.mobileLume;
    pending = new AbortController();
    const signal = pending.signal;
    $('testVideo').disabled = true;
    txt('videoError', 'Abrindo câmera…');
    const source = $('videoInput').value;
    const selector = ['user', 'environment'].includes(source)
      ? { facingMode: mobile ? { exact: source } : { ideal: source } }
      : { deviceId: { exact: source } };
    const height = +$('cameraHeight').value,
      fps = +$('cameraFPS').value;
    try {
      await mobile?.requestCamera?.();
      if (signal.aborted) return;
      const native = () => mobile.camera({rear:source === 'environment',height,fps:15,signal});
      const request = video => navigator.mediaDevices.getUserMedia({video,audio:false});
      let media;
      if (mobile?.camera && $('compatCamera').checked) media = await native();
      else {
        try {
          media = await request({
            ...selector,
            height: mobile ? {ideal:height} : {ideal:height,max:height},
            frameRate: mobile ? {ideal:fps} : {ideal:fps,max:fps},
          });
        } catch (err) {
          const denied = e => ['NotAllowedError','SecurityError'].includes(e.name);
          if (signal.aborted || !mobile || denied(err)) throw err;
          try { media = await request(selector); }
          catch (retry) {
            if (signal.aborted || denied(retry) || !mobile.camera ||
                !['user','environment'].includes(source)) throw retry;
            media = await native();
          }
        }
      }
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
      if (mobile) $('dialog').scrollTop = 0;
      $('preview').play().catch(() => {});
      $('publishVideo').disabled = false;
      txt('videoError', 'Prévia local. Confirme para enviar à sala.');
      await list(mobile ? source : track.getSettings().deviceId).catch(() => {});
    } catch (e) {
      if (id !== version) return;
      const denied = e.code === 'CAMERA_DENIED' || e.name === 'NotAllowedError';
      if (mobile) $('dialog').scrollTop = 0;
      show('cameraSettings', denied && !!mobile?.cameraSettings);
      txt('videoError', denied ? 'Permita o acesso à câmera nas configurações do aplicativo.'
        : stream ? 'Desligue a câmera atual antes de trocar neste aparelho.'
        : mobile?.camera ? 'Confira se a câmera está livre. Experimente o modo compatível ou troque a câmera.'
        : 'A câmera não abriu. Confira a permissão e o dispositivo selecionado.');
    } finally {
      if (id === version) $('testVideo').disabled = false;
    }
  };
  $('publishVideo').onclick = () => {
    if (!preview || preview.getVideoTracks()[0].readyState !== 'live') return;
    prefs.cameraHeight = +$('cameraHeight').value;
    prefs.cameraFPS = +$('cameraFPS').value;
    save();
    const old = stream;
    pending = null; // Closing the preview must not abort a published stream.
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
