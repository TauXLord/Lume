'use strict';
const { verify, createHash, createPublicKey } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const semver = require('semver');
const repo = 'TauXLord/Lume';
const suffix = {
  'win32-x64': 'exe',
  'darwin-arm64': 'zip',
  'darwin-x64': 'zip',
  'linux-x64': 'deb',
};
const current = require('./package.json').version;

function newest(list, channel, version = current) {
  if (!Array.isArray(list)) throw Error('Resposta inválida do GitHub.');
  return list
    .filter(
      (r) =>
        !r.draft &&
        typeof r.tag_name === 'string' &&
        /^v\d+\.\d+\.\d+(?:-beta\.\d+)?$/.test(r.tag_name) &&
        semver.valid(r.tag_name) &&
        (channel === 'beta' ||
          (!r.prerelease && !semver.prerelease(r.tag_name))) &&
        semver.gt(r.tag_name, version),
    )
    .sort((a, b) => semver.rcompare(a.tag_name, b.tag_name))[0];
}
function authenticate(raw, sig, pem, tag, target) {
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null, raw, key, sig))
    throw Error('Assinatura inválida.');
  const doc = JSON.parse(raw);
  const file = doc.files?.[target];
  if (
    !suffix[target] ||
    doc.version !== tag.slice(1) ||
    file?.name !== 'Lume-' + target + '.' + suffix[target] ||
    !/^[0-9a-f]{64}$/.test(file.sha256) ||
    !Number.isSafeInteger(file.size) ||
    file.size < 1 ||
    file.size > 600e6
  )
    throw Error('Manifesto incompatível com este dispositivo.');
  return file;
}
async function transfer(url, max, write) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(max > 5e6 ? 600000 : 20000),
    headers: { 'User-Agent': 'Lume/' + current },
  });
  if (!response.ok || !response.url.startsWith('https:'))
    throw Error('Download indisponível.');
  let n = 0;
  for await (const part of response.body) {
    n += part.length;
    if (n > max) throw Error('Download além do limite.');
    await write(part, n);
  }
  return n;
}
async function bytes(url, max) {
  const chunks = [];
  await transfer(url, max, (b) => chunks.push(b));
  return Buffer.concat(chunks);
}
async function verifyFile(file, expected) {
  const handle = await fs.open(file, 'r');
  const hash = createHash('sha256');
  try {
    if ((await handle.stat()).size !== expected.size)
      throw Error('Arquivo incompleto.');
    for await (const chunk of handle.createReadStream({ autoClose: false }))
      hash.update(chunk);
    if (hash.digest('hex') !== expected.sha256)
      throw Error('Integridade inválida.');
  } finally {
    await handle.close();
  }
}
function register({ app, shell, dialog, handle, window }) {
  const target = process.platform + '-' + process.arch;
  let pem;
  try {
    pem = require('node:fs').readFileSync(
      path.join(__dirname, 'updates.pub'),
      'utf8',
    );
  } catch {}
  let busy = false,
    inCall = true,
    ready = null,
    release = null;
  const notify = (data) => window()?.webContents.send('updates', data);
  const run =
    (fn) =>
    async (...args) => {
      if (busy) return;
      busy = true;
      try {
        await fn(...args);
      } catch (e) {
        notify({ phase: 'error', text: e.message.slice(0, 160) });
      } finally {
        busy = false;
      }
    };
  async function download() {
    if (!release || !pem)
      throw Error(
        'É necessária uma chave pública incorporada pelo distribuidor.',
      );
    const base =
      'https://github.com/' +
      repo +
      '/releases/download/' +
      release.tag_name +
      '/';
    const [raw, sig] = await Promise.all([
      bytes(base + 'manifest.json', 65536),
      bytes(base + 'manifest.sig', 64),
    ]);
    const expected = authenticate(raw, sig, pem, release.tag_name, target);
    const dir = await fs.mkdtemp(
      path.join(app.getPath('temp'), 'lume-update-'),
    );
    const file = path.join(dir, expected.name);
    try {
      let last = -1;
      const handle = await fs.open(file + '.part', 'wx', 0o600);
      try {
        await transfer(base + expected.name, expected.size, async (part, n) => {
          await handle.writeFile(part);
          const percent = Math.floor((n * 100) / expected.size);
          if (last !== percent) {
            last = percent;
            notify({ phase: 'progress', percent });
          }
        });
        await handle.sync();
      } finally {
        await handle.close();
      }
      await verifyFile(file + '.part', expected);
      await fs.rename(file + '.part', file);
      ready = { file, expected, dir };
      notify({
        phase: 'ready',
        text: inCall
          ? 'Pronta para instalar ao sair da sala.'
          : 'Download verificado. Abra o instalador.',
      });
    } catch (e) {
      await fs.rm(dir, { recursive: true, force: true });
      throw e;
    }
  }
  handle('call', (value) => {
    inCall = value !== false;
  });
  handle(
    'check',
    run(async (channel, automatic) => {
      if (ready)
        return notify({ phase: 'ready', text: 'Atualização já verificada.' });
      if (!suffix[target]) throw Error('Não há pacote para esta plataforma.');
      const list = JSON.parse(
        await bytes(
          'https://api.github.com/repos/' + repo + '/releases?per_page=40',
          5e6,
        ),
      );
      release = newest(list, channel);
      if (!release)
        return notify({
          phase: 'idle',
          text: 'Nenhuma versão mais recente neste canal.',
        });
      notify({
        phase: 'found',
        text:
          release.tag_name +
          ' · ' +
          target +
          (pem ? '' : ' · Instalação bloqueada sem chave pública.'),
        notes: String(release.body || '').slice(0, 5000),
        signed: !!pem,
      });
      if (automatic === true && pem) await download();
    }),
  );
  handle('download', run(download));
  handle(
    'install',
    run(async () => {
      if (!ready || inCall) throw Error('Encerre a chamada antes de instalar.');
      const consent = await dialog.showMessageBox(window(), {
        message: 'Abrir o pacote verificado e fechar o Lume?',
        detail:
          'Finalize a instalação pelo sistema. Os dados ficam em pasta separada.',
        buttons: ['Cancelar', 'Abrir pacote'],
        cancelId: 0,
        defaultId: 0,
      });
      if (consent.response !== 1) return;
      await verifyFile(ready.file, ready.expected);
      if (inCall) throw Error('Atualização adiada durante a chamada.');
      const failure = await shell.openPath(ready.file);
      if (failure) throw Error('O sistema não abriu o instalador.');
      app.quit();
    }),
  );
}
module.exports = { register, authenticate, newest, verifyFile };
