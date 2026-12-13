'use strict';
const { readFileSync, writeFileSync } = require('node:fs');
const { generateKeyPairSync, sign, createHash } = require('node:crypto');
const path = require('node:path');
const { createRequire } = require('node:module');
const desktop = createRequire(require.resolve('../desktop/package.json'));
const { version, repo, targets, policy, trustedManifest } = desktop('./signature.cjs');

async function build(dir) {
  const { GITHUB_REF: ref, GITHUB_SHA: commit, GITHUB_REPOSITORY } = process.env;
  const tag = 'v' + version;
  if (GITHUB_REPOSITORY !== repo || !tag.includes('-beta.'))
    throw Error('Somente betas do repositório oficial.');
  policy(tag, ref, commit);
  const files = {};
  for (const [target, ext] of Object.entries(targets)) {
    const name = 'Lume-' + target + '.' + ext;
    const data = readFileSync(path.join(dir, name));
    files[target] = { name, size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
  }
  const pair = generateKeyPairSync('ed25519');
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' });
  const raw = Buffer.from(JSON.stringify({ version, ref, commit, files, publicKey }, null, 2));
  const sig = sign(null, raw, pair.privateKey);
  const bundle = await desktop('sigstore').sign(raw, { timeout: 30000 });
  const proof = Buffer.from(JSON.stringify(bundle));
  for (const target of Object.keys(targets))
    await trustedManifest(raw, sig, proof, tag, target);
  for (const [name, bytes] of Object.entries({
    'manifest.json': raw, 'manifest.sig': sig, 'manifest.sigstore.json': proof,
  })) writeFileSync(path.join(dir, name), bytes, { flag: 'wx' });
  console.log('Manifesto assinado e verificado para quatro plataformas.', tag, commit);
}
build(process.argv[2]).catch(e => {
  // Never log a token or a nested HTTP error from an OIDC provider.
  console.error('Falha na assinatura ou verificação:', e.code || e.name);
  process.exitCode = 1;
});
