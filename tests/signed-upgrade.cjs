// Run on Linux x64 with the seven files from a signed desktop run.
// Only release transport, the previous version number and OS UI are fixtures.
// Real files, TUF trust metadata, certificate, log, Ed25519 and hashes are used.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { Readable } = require('node:stream');
const dir = path.resolve(process.argv[2] || 'dist');
const asset = name => path.join(dir, name);
const raw = fs.readFileSync(asset('manifest.json'));
const sig = fs.readFileSync(asset('manifest.sig'));
const proof = fs.readFileSync(asset('manifest.sigstore.json'));
const { version, files } = JSON.parse(raw);
const tag = 'v' + version;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'lume-qa-'));
const originalFetch = global.fetch;
const signature = require('../desktop/signature.cjs');
signature.version = '2.0.0-beta.3';
const { register, verifyFile } = require('../desktop/updater.cjs');
const { generateKeyPairSync, sign } = require('node:crypto');
async function exercise() {
  const target = process.platform + '-' + process.arch;
  const current = files[target];
  assert(current);
  const cache = path.join(scratch,'sigstore');
  const validated = await signature.trustedManifest(raw, sig, proof, tag, target, cache);
  assert.deepEqual(validated,current);
  for (const platform of Object.keys(signature.targets)) {
    const expected = signature.authenticate(raw, sig, JSON.parse(raw).publicKey, tag, platform);
    await verifyFile(asset(expected.name), expected);
    console.log('SHA-256 OK', expected.name);
  }
  const other = generateKeyPairSync('ed25519');
  const forged = Buffer.from(JSON.stringify({...JSON.parse(raw),
    publicKey:other.publicKey.export({format:'pem',type:'spki'})}));
  await assert.rejects(signature.trustedManifest(forged, sign(null, forged, other.privateKey),
    proof, tag, target, cache), err => /SIGNATURE|TLOG/.test(err.code));
  console.log('Outra chave com comprovante reaproveitado foi recusada');
  let altered = false, opened = 0, exits = 0, calls = 0;
  const commands = {}, events = [];
  const url = 'https://github.com/TauXLord/Lume/releases/download/' + tag + '/';
  // Response objects created from a buffer have an empty URL by default.
  // Preserve the final HTTPS URL just like the network would.
  function served(url, response) {
    return Object.defineProperty(response, 'url', {value:url});
  }
  global.fetch = async (u, opts) => {
    if (u === 'https://api.github.com/repos/TauXLord/Lume/releases?per_page=40')
      return served(u,Response.json([{tag_name:tag,prerelease:true}]));
    if (typeof u !== 'string' || !u.startsWith(url)) return originalFetch(u, opts);
    const name = u.slice(url.length);
    assert.ok(['manifest.json','manifest.sig','manifest.sigstore.json',current.name].includes(name));
    if (name === current.name) calls++;
    if (altered && name === 'manifest.sig') return served(u,new Response(Buffer.alloc(64)));
    return served(u,new Response(Readable.toWeb(fs.createReadStream(asset(name)))));
  };
  register({
    app:{getPath:()=>scratch, quit:()=>exits++},
    shell:{openPath:async f=>{assert.equal(path.basename(f),current.name);opened++;return ''}},
    dialog:{showMessageBox:async()=>({response:1})},
    handle:(key,fn)=>commands[key]=fn,
    window:()=>({webContents:{send:(_,event)=>events.push(event)}})
  });
  const phase = value => assert.equal(events.at(-1).phase, value, JSON.stringify(events.at(-1)));
  const check = () => commands.check('beta',true);
  await commands.check('stable', true); phase('idle');
  altered = true;
  await check(); phase('error'); assert.equal(calls,0);
  altered = false;
  await check(); phase('ready'); assert.equal(calls,1);
  assert(events.some(e=>e.percent===100));
  await commands.install(); assert.equal(opened,0); assert.equal(exits,0);
  await commands.check('stable',true); phase('idle');
  const staged = () => fs.readdirSync(scratch).find(s=>s.startsWith('lume-update-'));
  assert.equal(staged(), undefined);
  await commands.call(false);
  await commands.check('beta',false);phase('found');assert.equal(calls,1);
  await commands.download();phase('ready');
  const fd = fs.openSync(path.join(scratch,staged(),current.name),'r+');
  const first = Buffer.alloc(1);
  fs.readSync(fd, first,0,1,0);
  first[0] ^= 1;
  fs.writeSync(fd,first,0,1,0);
  fs.closeSync(fd);
  await commands.install();phase('error');
  assert.equal(opened,0);assert.equal(exits,0);assert.equal(staged(),undefined);
  await commands.download();phase('ready');
  await commands.install();assert.equal(opened,1);assert.equal(exits,1);
  console.log('OK automático, manual, canal, chamada, adulteração e entrega ao instalador simulado');
}
exercise().finally(()=>{
  global.fetch=originalFetch;
  fs.rmSync(scratch,{recursive:true,force:true});
}).catch(error=>{console.error(error);process.exitCode=1});
