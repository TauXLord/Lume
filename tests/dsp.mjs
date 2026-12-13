import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { adapt } from '../web/adaptive.js';

const module = new WebAssembly.Module(readFileSync(process.argv[2]));
const dsp = new WebAssembly.Instance(module).exports;
const input = new Float32Array(dsp.memory.buffer, dsp.samples(), 512);
let state = 0, reference = 0;
for (const gate of [0, 1, 25, 50, 75, 100]) {
  for (let frame = 0; frame < 500; frame++) {
    const amplitude = frame % 8 === 0 ? (frame + 1) / 500 : 0;
    let energy = 0;
    for (let i = 0; i < 512; i++) {
      input[i] = amplitude * Math.sin(i / 5);
      energy += input[i] ** 2;
    }
    const db = 20 * Math.log10(Math.max(.000001, Math.sqrt(energy/512)));
    reference = db > (gate ? -68 + .52 * gate : -48) ? 4 : Math.max(0,reference - 1);
    state = dsp.voice(gate, state);
    assert.equal(state, reference);
  }
}
for (const loss of [0,.025,.03,.07,.08])
  for (const rtt of [0,240,245,450,451])
    for (const reason of ['cpu','bandwidth','none'])
      for (const ratio of [.24,.32,.5,1]) {
        const reference = adapt(ratio, loss, rtt, reason);
        globalThis.lume = { media:dsp };
        assert.equal(adapt(ratio, loss, rtt, reason), reference);
        delete globalThis.lume;
      }
console.log('OK • 3000 janelas de voz e 300 decisões de bitrate');
