'use strict';
const { readFileSync, writeFileSync } = require('node:fs');
const { createPrivateKey, sign, createHash, verify } = require('node:crypto');
const path = require('node:path');
const { version } = require('../desktop/package.json');
const dir = process.argv[2];
const key = createPrivateKey(process.env.LUME_UPDATE_PRIVATE_KEY);
if (key.asymmetricKeyType !== 'ed25519') throw Error('Use Ed25519');
const files = {};
for (const [target, ext] of Object.entries({
  'linux-x64': 'deb',
  'win32-x64': 'exe',
  'darwin-arm64': 'zip',
  'darwin-x64': 'zip',
})) {
  const name = 'Lume-' + target + '.' + ext;
  const data = readFileSync(path.join(dir, name));
  files[target] = {
    name,
    size: data.length,
    sha256: createHash('sha256').update(data).digest('hex'),
  };
}
const manifest = Buffer.from(JSON.stringify({ version, files }, null, 2));
const signature = sign(null, manifest, key);
if (!verify(null, manifest, process.env.LUME_UPDATE_PUBLIC_KEY, signature))
  throw Error('Chave pública incompatível');
writeFileSync(path.join(dir, 'manifest.json'), manifest);
writeFileSync(path.join(dir, 'manifest.sig'), signature);
