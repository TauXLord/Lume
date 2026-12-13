const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, sign, createHash } = require('node:crypto');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { newest, authenticate, verifyFile } = require('../desktop/updater.cjs');

test('SemVer descarta versões antigas, tags arbitrárias, rascunhos e beta no canal estável', () => {
  const list = [
    'v2.0.0-beta.9',
    'v2.0.0',
    'v1.9.0',
    'v2.1.0-beta.10',
    'v2.1.0-beta.9',
    'v2.2.0+foo',
  ].map((tag_name) => ({ tag_name }));
  list.push({ tag_name: 'v3.0.0', draft: true });
  assert.equal(newest(list, 'stable').tag_name, 'v2.0.0');
  assert.equal(newest(list, 'beta').tag_name, 'v2.1.0-beta.10');
  assert.equal(newest(list, 'stable', '2.0.0'), undefined);
});
test('assinatura, alvo e hash são verificados antes da entrega ao sistema', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pub = publicKey.export({ type: 'spki', format: 'pem' });
  const data = Buffer.from('package');
  const file = {
    name: 'Lume-linux-x64.deb',
    size: data.length,
    sha256: createHash('sha256').update(data).digest('hex'),
  };
  const doc = Buffer.from(
    JSON.stringify({ version: '2.0.0', files: { 'linux-x64': file } }),
  );
  const sig = sign(null, doc, privateKey);
  const check = (bytes, tag, os) => authenticate(bytes, sig, pub, tag, os);
  assert.deepEqual(check(doc, 'v2.0.0', 'linux-x64'), file);
  assert.throws(() => check(doc, 'v2.1.0', 'linux-x64'));
  assert.throws(() => check(doc, 'v2.0.0', 'darwin-arm64'));
  assert.throws(() =>
    check(Buffer.concat([doc, Buffer.from(' ')]), 'v2.0.0', 'linux-x64'),
  );
  const dir = await mkdtemp(join(tmpdir(), 'lume-test-')),
    p = join(dir, file.name);
  try {
    await writeFile(p, data);
    await verifyFile(p, file);
    await writeFile(p, 'changed');
    await assert.rejects(verifyFile(p, file));
    await writeFile(p, '');
    await assert.rejects(verifyFile(p, file));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('certificado limitado ao workflow e ref oficiais, sem aceitar beta como estável', () => {
  const {policy} = require('../desktop/signature.cjs');
  const sha = 'a'.repeat(40);
  const ref = 'refs/heads/release/beta';
  const tag = 'v2.0.0-beta.4';
  const id = new RegExp(policy(tag, ref, sha).certificateIdentityURI);
  const uri = 'https://github.com/TauXLord/Lume/.github/workflows/packages.yml@' + ref;
  assert.ok(id.test(uri));
  for (const wrong of [uri+'2', 'x'+uri, uri.replace('TauXLord','fork'),
    uri.replace('packages.yml','packagesXyml'), uri.replace('github.com','githubXcom')])
    assert.ok(!id.test(wrong));
  assert.throws(() => policy('v2.0.0', ref, sha));
  assert.throws(() => policy(tag, 'refs/pull/1/merge', sha));
  assert.throws(() => policy(tag, 'refs/heads/main', 'abc'));
});
test('recusa chave autoassinada sem certificado e envelope de outro tipo', async () => {
  const {trustedManifest} = require('../desktop/signature.cjs');
  for (const proof of [{}, {dsseEnvelope:{},messageSignature:{}}])
    await assert.rejects(trustedManifest(Buffer.from('{}'),Buffer.alloc(64),
      Buffer.from(JSON.stringify(proof)),'v2.0.0','linux-x64'),/incompleto/);
});
