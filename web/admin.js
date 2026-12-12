import { $, el, show, panel, avatar, toast, confirmAction } from './view.js';
import { account, addFriend } from './identity.js';
import { thumbnail } from './settings.js';

const roles = [
  'Visitante',
  'Membro',
  'Moderador',
  'Administrador',
  'Proprietário',
];
let policy = {},
  state = {},
  send,
  me;
export function setupAdmin(dispatch) {
  send = dispatch;
  $('manage').onclick = () => {
    $('roomName').value = state.name || 'Entre amigos';
    $('roomLimit').value = state.limit;
    $('roomLimit').max = policy.max;
    $('roomMode').value = state.mode;
    $('roomPhoto').value = '';
    const list = $('banned');
    list.replaceChildren();
    for (const uid of policy.bans || [])
      list.append(command('Desbanir ' + uid.slice(0, 12), { t: 'unban', uid }));
    panel('administration');
  };
  $('roomSave').onclick = async () => {
    const limit = +$('roomLimit').value,
      name = $('roomName').value.trim(),
      mode = $('roomMode').value;
    if (
      !Number.isInteger(limit) ||
      limit < Math.max(2, state.users.length) ||
      limit > policy.max ||
      !/^[/\p{L}\p{N} ._'-]{1,26}$/u.test(name) ||
      name.includes('/')
    )
      return ($('adminError').textContent =
        'Confira o nome e a capacidade da sala.');
    try {
      const file = $('roomPhoto').files[0];
      const image = file ? await thumbnail(file) : policy.image || '';
      send({ t: 'configure', name, limit, mode, image });
      $('dialog').close();
    } catch (e) {
      $('adminError').textContent = e.message;
    }
  };
  $('newInvite').onclick = () => {
    const alias = $('alias').value,
      minutes = +$('minutes').value,
      uses = +$('uses').value;
    if (
      !/^[a-z0-9-]{0,20}$/i.test(alias) ||
      ![minutes, uses].every(
        (n) => Number.isInteger(n) && n >= 0 && n <= 525600,
      )
    )
      return ($('inviteText').textContent = 'Confira o apelido e os limites.');
    send({ t: 'invitation', alias, minutes, uses });
  };
}
export function configure(m, id) {
  if (m.t === 'policy') {
    policy = m;
    return;
  }
  state = m;
  me = id;
  const role = state.users.find((u) => u.id === me)?.role || 0;
  show('hostTools', role >= 2);
  show('manage', role >= 3);
  show('invite', role >= 3);
  if (role < 2) show('queue', false);
}
function command(text, obj, cls = 'secondary') {
  const button = el('button', cls + ' full', text);
  button.onclick = () => {
    send(obj);
    $('dialog').close();
  };
  return button;
}
export function inspect(u) {
  const self = state.users.find((p) => p.id === me);
  const box = $('details');
  box.replaceChildren();
  box.append(
    avatar(u),
    el('h2', '', u.name),
    el('p', '', '@' + (u.user || 'visitante') + ' · ' + roles[u.role]),
    el('p', '', u.note),
    el('p', '', u.bio),
    el('small', '', u.uid || 'Sem conta vinculada'),
  );
  if (u.uid && u.id !== me && account) {
    const f = account.friends.find((f) => f.id === u.uid);
    const b = el(
      'button',
      'secondary full',
      f?.state === 'friend' ? 'Ver amizade' : 'Gerenciar amizade',
    );
    b.onclick = () => addFriend(u.uid);
    box.append(b);
  }
  if (self.role >= 2 && u.role < self.role && u.id !== 0) {
    for (const [bit, label] of [
      [1, 'microfone'],
      [2, 'tela'],
      [4, 'câmera'],
    ])
      box.append(
        command((u.mask & bit ? 'Liberar ' : 'Restringir ') + label, {
          t: 'restrict',
          id: u.id,
          mask: u.mask ^ bit,
        }),
      );
    if (u.uid)
      box.append(command('Banir conta', { t: 'ban', id: u.id }, 'danger'));
  }
  if (self.role === 4 && u.uid && u.id !== me) {
    box.append(el('h3', '', 'Permissões'));
    roles.forEach((name, role) => {
      if (role === 4 && !self.uid) return;
      const obj = { t: 'role', id: u.id, role };
      const b = command(
        role === 4 ? 'Transferir propriedade' : 'Definir como ' + name,
        obj,
      );
      if (role === 4)
        b.onclick = () =>
          confirmAction(
            'Transferir propriedade?',
            'Você se tornará administrador. O computador anfitrião continuará hospedando a sala.',
            () => send(obj),
          );
      box.append(b);
    });
  }
  panel('details');
}
