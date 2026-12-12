import {FuseVersion,FuseV1Options as F,flipFuses,getCurrentFuseWire,FuseState} from '@electron/fuses';
import {createPackage,getRawHeader} from '@electron/asar';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const [, , app, resources] = process.argv;
const archive=join(resources,'app.asar');
await createPackage(join(resources,'app'),archive);
const hash=createHash('sha256').update(getRawHeader(archive).headerString).digest('hex');
const fuses={
 [F.RunAsNode]:false,
 [F.EnableNodeOptionsEnvironmentVariable]:false,
 [F.EnableNodeCliInspectArguments]:false,
 [F.GrantFileProtocolExtraPrivileges]:false,
 [F.OnlyLoadAppFromAsar]:true,
 [F.EnableEmbeddedAsarIntegrityValidation]:app.endsWith('.app')
};
await flipFuses(app,{version:FuseVersion.V1,...fuses});
const actual=await getCurrentFuseWire(app);
for(const [k,enabled] of Object.entries(fuses)){
 assert.equal(actual[k],enabled?FuseState.ENABLE:FuseState.DISABLE);
}
console.log(hash);
