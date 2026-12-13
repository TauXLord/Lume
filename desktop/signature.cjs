'use strict';
const { createPublicKey, verify } = require('node:crypto');
const { version } = require('./package.json');
const repo = 'TauXLord/Lume';
const targets = {
  'win32-x64': 'exe',
  'darwin-arm64': 'zip',
  'darwin-x64': 'zip',
  'linux-x64': 'deb',
};

function policy(tag, ref, commit) {
  if (!/^v\d+\.\d+\.\d+(?:-beta\.\d+)?$/.test(tag) ||
      !/^[a-f0-9]{40}$/.test(commit) ||
      !(ref === 'refs/heads/main' ||
        (ref === 'refs/heads/release/beta' && tag.includes('-beta.'))))
    throw Error('Origem da atualização não autorizada.');
  const workflow = 'https://github.com/' + repo + '/.github/workflows/packages.yml@' + ref;
  return {
    certificateIssuer: 'https://token.actions.githubusercontent.com',
    certificateIdentityURI: '^' + workflow.replaceAll('.', '\\.') + '$',
    certificateOIDs: {
      '1.3.6.1.4.1.57264.1.13': commit,
      '1.3.6.1.4.1.57264.1.14': ref,
      '1.3.6.1.4.1.57264.1.15': '1494365540',
    },
    tlogThreshold: 1, ctLogThreshold: 1, timeout: 15000, retry: { retries: 1 },
  };
}

function authenticate(raw, sig, pem, tag, target) {
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null, raw, key, sig))
    throw Error('Assinatura inválida.');
  const doc = JSON.parse(raw);
  const file = doc.files?.[target];
  if (!Object.hasOwn(targets, target) || doc.version !== tag.slice(1) ||
      file?.name !== 'Lume-' + target + '.' + targets[target] ||
      !/^[0-9a-f]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.size) ||
      file.size < 1 || file.size > 600e6)
    throw Error('Manifesto incompatível com este dispositivo.');
  return file;
}

async function trustedManifest(raw, sig, proof, tag, target, cache) {
  const doc = JSON.parse(raw);
  const bundle = JSON.parse(proof);
  // Reject other payload types. DSSE can carry its own unrelated signed payload.
  const material = bundle.verificationMaterial;
  const chain = material?.x509CertificateChain?.certificates;
  const certificate = material?.certificate ?? (chain?.length === 1 && chain[0]);
  if (!bundle.messageSignature || bundle.dsseEnvelope ||
      !certificate?.rawBytes || material.publicKey || (material.certificate && chain) ||
      !material.tlogEntries?.length ||
      typeof doc.publicKey !== 'string' || !doc.publicKey.startsWith('-----BEGIN PUBLIC KEY-----'))
    throw Error('Comprovante de assinatura incompleto.');
  const options = policy(tag, doc.ref, doc.commit);
  if (cache) options.tufCachePath = cache;
  const file = authenticate(raw, sig, doc.publicKey, tag, target);
  // A key inside the manifest cannot establish trust on its own.
  await require('sigstore').verify(bundle, raw, options);
  return file;
}
module.exports = { repo, targets, version, policy, authenticate, trustedManifest };
