'use strict';
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const semver = require('semver');
const { repo, targets: suffix, version: current, trustedManifest, authenticate } = require('./signature.cjs');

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
  let busy = false,
    inCall = true,
    ready = null,
    release = null,
    selected = null;
  const notify = (data) => window()?.webContents.send('updates', data);
  const run =
    (fn) =>
    async (...args) => {
      if (busy) return;
      busy = true;
      try {
        await fn(...args);
      } catch (e) {
        notify({ phase: ready ? 'ready' : 'error', retry: release && !ready ? 'download' : null,
          text: e.message.slice(0, 160) });
      } finally {
        busy = false;
      }
    };
  async function download() {
    if (!release || ready) throw Error('Consulte a versão antes de baixar.');
    const base =
      'https://github.com/' +
      repo +
      '/releases/download/' +
      release.tag_name +
      '/';
    notify({ phase: 'verifying', text: 'Verificando a assinatura do Lume…' });
    const [raw, sig, proof] = await Promise.all([
      bytes(base + 'manifest.json', 65536),
      bytes(base + 'manifest.sig', 64),
      bytes(base + 'manifest.sigstore.json', 256000),
    ]);
    const expected = await trustedManifest(raw, sig, proof, release.tag_name, target,
      path.join(app.getPath('userData'), 'sigstore')).catch((error) => {
        if (error.code?.startsWith?.('TUF_'))
          throw Error('Não foi possível consultar a cadeia de confiança. Tente novamente.');
        throw Error('Não foi possível confirmar a assinatura oficial. Download bloqueado.');
      });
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
      if (channel !== selected && ready) {
        await fs.rm(ready.dir, { recursive: true, force: true });
        ready = null;
      }
      selected = channel;
      if (ready)
        return notify({ phase: 'ready', text: 'Atualização já verificada.' });
      if (!suffix[target]) throw Error('Não há pacote para esta plataforma.');
      release = null;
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
          target,
        notes: String(release.body || '').slice(0, 5000),
      });
      if (automatic === true) await download();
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
      try {
        await verifyFile(ready.file, ready.expected);
      } catch (error) {
        const corrupt = ready;
        ready = null;
        await fs.rm(corrupt.dir, { recursive: true, force: true });
        throw error;
      }
      if (inCall) throw Error('Atualização adiada durante a chamada.');
      const failure = await shell.openPath(ready.file);
      if (failure) throw Error('O sistema não abriu o instalador.');
      app.quit();
    }),
  );
}
module.exports = { register, authenticate, newest, verifyFile };
