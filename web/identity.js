import { $, el, txt, show, panel, confirmAction, toast } from './view.js';
import { prefs, save } from './settings.js';
// The native bridge connects during startup, after this module loads.
let native = null,
  mobile = window.mobileLume;
let key,
  remote,
  token = '',
  busy = false,
  inRoom;
export let account = null;
const fields = [
  'name',
  'avatar',
  'note',
  'status',
  'bio',
  'private',
  'hideDevice',
  'performance',
  'fps',
  'height',
  'bitrate',
  'motion',
  'sounds',
  'calls',
  'streams',
];
export function device() {
  if (prefs.hideDevice) return 'unknown';
  if (
    account?.sessions.filter((s) => Date.now() / 1000 - s.seen < 75).length > 1
  )
    return 'multiple';
  if (native) return 'desktop';
  if (
    /iPad|Tablet/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  )
    return 'tablet';
  return /Mobi|Android/i.test(navigator.userAgent) ? 'phone' : 'browser';
}
async function api(op, data = {}) {
  const body = { op, token, ...data };
  const out = remote
    ? await (native || mobile).remote(body)
    : await fetch('/account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Lume': key },
        body: JSON.stringify(body),
      }).then((r) => r.json());
  if (out.expired) {await forget(); window.dispatchEvent(new Event('sessionexpired'))}
  if (out.error) throw Error(out.error);
  return out;
}
async function forget() {
  account = null;
  Object.assign(prefs,{user:'',name:'',avatar:'',bio:'',note:'',status:'online'});
  $('name').value='';save(true);
  token = '';
  txt('access', 'Conta');
  $('recoveryKey').value = '';
  await native?.vault?.(null);
}
export async function proof(challenge, endpoint) {
  if (!account || !challenge.startsWith('lume-join-v1|' + endpoint + '|'))
    throw Error('Desafio de entrada incorreto.');
  const signed = await api('sign', { challenge });
  if (signed.id !== account.id) throw Error('Identidade mudou.');
  return { uid: signed.id, proof: signed.proof };
}
export async function syncProfile() {
  if (!account || !token) return;
  const profile = Object.fromEntries(fields.map((k) => [k, prefs[k]]));
  try {
    await api('save', { profile });
  } catch {
    toast('Não foi possível sincronizar o perfil.');
  }
}
function loadProfile() {
  const p = account.profile;
  for (const k of fields)
    if (p[k] != null && typeof p[k] === typeof prefs[k]) prefs[k] = p[k];
  prefs.user = account.user;
  prefs.name = p.name || prefs.name || account.user;
  $('name').value = prefs.name;
  save(true);
}
function action(row, label, op, data) {
  const b = el('button', 'secondary small', label);
  b.onclick = () => execute(op, data);
  row.append(b);
}
function render() {
  show('loginPanel', !account);
  show('accountPanel', !!account);
  show('rememberRow', !!native?.vault);
  show('recoveryBox', !!$('recoveryKey').value);
  txt('access', account ? '@' + account.user : 'Conta');
  if (!account) return;
  txt('accountName', '@' + account.user);
  $('myID').value = account.id;
  $('contacts').replaceChildren();
  $('sessions').replaceChildren();
  for (const f of account.friends) {
    const line = el('div', 'contact');
    const status = {
      friend: f.online ? 'Online' : 'Offline',
      incoming: 'Pedido recebido',
      pending: 'Pedido enviado',
      blocked: 'Bloqueado',
    };
    line.append(el('strong', '', '@' + f.user + ' · ' + status[f.state]));
    if (f.profile)
      line.append(
        el(
          'p',
          'fine',
          [f.profile.name, f.profile.note, f.profile.bio]
            .filter(Boolean)
            .join(' · '),
        ),
      );
    const args = { other: f.id };
    if (f.state === 'incoming') action(line, 'Aceitar', 'accept', args);
    if (f.state === 'blocked') action(line, 'Desbloquear', 'unblock', args);
    else {
      action(
        line,
        f.state === 'incoming' ? 'Recusar' : 'Remover',
        'remove',
        args,
      );
      action(line, 'Bloquear', 'block', args);
    }
    $('contacts').append(line);
  }
  for (const s of account.sessions) {
    const row = el('div', 'contact');
    row.append(
      el(
        'span',
        '',
        s.device + ' · ' + new Date(s.seen * 1000).toLocaleString('pt-BR'),
      ),
    );
    if (s.id === account.session) row.append(el('strong', '', 'Este aparelho'));
    else action(row, 'Revogar', 'revoke', { session: s.id });
    $('sessions').append(row);
  }
  $('logout').disabled = $('deleteAccount').disabled = inRoom();
}
async function execute(op, data = {}) {
  if (busy) return;
  busy = true;
  txt('loginError', '');
  try {
    const result = await api(op, data);
    if (op === 'logout' || op === 'delete') await forget();
    if (result.account) account = result.account;
    if (result.token) {
      token = result.token;
      if (native?.vault) {
        const ok = await native.vault($('remember').checked ? token : null);
        if ($('remember').checked && !ok)
          txt(
            'loginError',
            'Cofre seguro indisponível. Entre novamente ao reabrir.',
          );
      }
      loadProfile();
      await syncProfile();
    }
    if (result.recovery) $('recoveryKey').value = result.recovery;
    $('otherID').value = '';
  } catch (e) {
    txt('loginError', e.message);
  } finally {
    busy = false;
    render();
  }
}
export function addFriend(id) {
  $('access').click();
  $('otherID').value = id;
}
export async function identity(localKey, active) {
  native = window.lume || null;
  mobile = window.mobileLume;
  key = localKey;
  inRoom = active;
  if (!key && !mobile?.directory) return;
  remote = mobile?.directory || (await native?.directory?.());
  txt(
    'serverLabel',
    remote ||
      'Conta local neste computador. Para usar vários dispositivos, configure um servidor de contas compartilhado.',
  );
  show('access');
  $('access').onclick = () => {
    render();
    panel('identity');
  };
  $('dialog').addEventListener('close', () => {
    for (const k of [
      'loginPassword',
      'recovery',
      'recoveryKey',
      'deletePassword',
    ])
      $(k).value = '';
  });
  for (const op of ['register', 'login', 'recover'])
    $(op).onclick = () => {
      if (inRoom())
        return txt('loginError', 'Saia da sala antes de mudar de identidade.');
      const data = {
        user: $('loginUser').value,
        password: $('loginPassword').value,
        recovery: $('recovery').value,
        device: device(),
      };
      $('loginPassword').value = $('recovery').value = '';
      execute(op, data);
    };
  $('addFriend').onclick = () =>
    execute('friend', { other: $('otherID').value.trim() });
  $('logout').onclick = () => execute('logout');
  $('deleteAccount').onclick = () => {
    const password = $('deletePassword').value;
    $('deletePassword').value = '';
    confirmAction(
      'Excluir sua conta?',
      'O perfil, as amizades e as sessões serão apagados do servidor.',
      () => {
        panel('identity');
        execute('delete', { password });
      },
    );
  };
  token = (await native?.vault?.().catch(() => null)) || '';
  if (token) {
    await execute('me');
    if (account) loadProfile();
  }
  setInterval(async () => {
    if (!token || busy) return;
    const incoming =
      account?.friends.filter((f) => f.state === 'incoming').length || 0;
    await execute('me');
    if (
      account?.friends.filter((f) => f.state === 'incoming').length > incoming
    )
      window.dispatchEvent(new Event('friendrequest'));
  }, 30000);
}
