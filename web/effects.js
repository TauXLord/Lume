import { prefs, save } from './settings.js';
import { $, el, range, panel } from './view.js';

const cues = {
  enter: ['Participante entrou', 392, 587],
  leave: ['Participante saiu', 587, 392],
  micOn: ['Microfone ligado', 330, 494],
  micOff: ['Microfone desligado', 494, 330],
  outputOn: ['Som ligado', 440, 660],
  outputOff: ['Som desligado', 660, 440],
  shareOn: ['Tela iniciada', 392, 523, 784],
  shareOff: ['Tela encerrada', 784, 523, 392],
  cameraOn: ['Câmera ligada', 440, 554, 659],
  cameraOff: ['Câmera desligada', 659, 554, 440],
  sent: ['Mensagem enviada', 740],
  received: ['Mensagem recebida', 659, 880],
  request: ['Pedido de entrada', 523, 659, 523],
  accepted: ['Entrada aceita', 494, 740, 988],
  denied: ['Entrada recusada', 440, 370, 294],
  friend: ['Pedido de amizade', 587, 740, 880],
  lost: ['Conexão perdida', 370, 277, 220],
  back: ['Reconexão', 330, 440, 659],
};
let audio,
  sharing = () => false;
export function cue(key, preview = false) {
  const mix = prefs.sounds;
  const item = mix[key];
  if (
    !item ||
    sharing() ||
    (!preview && (!mix.enabled || !item.enabled || prefs.status === 'busy'))
  )
    return;
  try {
    if (!audio) return;
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    const level = (0.075 * mix.volume * item.volume) / 10000;
    if (level <= 0) return;
    cues[key].slice(1).forEach((hz, i) => {
      const at = audio.currentTime + i * 0.082,
        tone = audio.createOscillator(),
        gain = audio.createGain();
      tone.frequency.value = hz;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(level, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.00001, at + 0.19);
      tone.connect(gain).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 0.2);
    });
  } catch {}
}
function defaults() {
  const data = { enabled: true, volume: 55 };
  for (const k of Object.keys(cues)) data[k] = { enabled: true, volume: 80 };
  return data;
}
function draw() {
  const mix = prefs.sounds,
    list = $('cueList');
  list.replaceChildren();
  $('allSounds').checked = mix.enabled;
  $('allSounds').onchange = () => {
    mix.enabled = $('allSounds').checked;
    save();
  };
  list.append(range('Geral', mix, 'volume', () => {}));
  for (const [k, [text]] of Object.entries(cues)) {
    const row = el('div', 'cue'),
      label = el('label', 'check'),
      check = el('input'),
      play = el('button', 'secondary small', 'Ouvir');
    check.type = 'checkbox';
    check.checked = mix[k].enabled;
    check.onchange = () => {
      mix[k].enabled = check.checked;
      save();
    };
    label.append(check, document.createTextNode(text));
    play.onclick = () => cue(k, true);
    row.append(
      label,
      play,
      range('Volume', mix[k], 'volume', () => {}),
    );
    list.append(row);
  }
}
export function effects(isSharing) {
  sharing = isSharing;
  const saved = prefs.sounds;
  prefs.sounds = defaults();
  const restore = (out, old) => {
    if (typeof old?.enabled === 'boolean') out.enabled = old.enabled;
    if (Number.isFinite(old?.volume)) out.volume = Math.max(0, Math.min(100, old.volume));
  };
  restore(prefs.sounds, saved);
  for (const key of Object.keys(cues)) restore(prefs.sounds[key], saved[key]);
  document.documentElement.dataset.motion = prefs.motion;
  const unlock = () => {
    try {
      audio ??= new AudioContext();
      audio.resume().catch(() => {});
    } catch {}
  };
  for (const ev of ['pointerdown', 'keydown'])
    document.addEventListener(ev, unlock, { once: true });
  window.addEventListener('friendrequest', () => cue('friend'));
  $('motion').value = prefs.motion;
  $('motion').onchange = () => {
    document.documentElement.dataset.motion = prefs.motion = $('motion').value;
    save();
  };
  $('effects').onclick = () => {
    draw();
    panel('sounds');
  };
  $('resetSounds').onclick = () => {
    prefs.sounds = defaults();
    draw();
    save(true);
  };
  $('soundBack').onclick = () => panel('settings');
}
