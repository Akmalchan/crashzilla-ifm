import fs from 'node:fs';
import { fitToCamera } from '../lib/fit.js';
const out = {};
for (const v of ['cabin', 'prius']) {
  const tr = JSON.parse(fs.readFileSync(`pan2/track/${v}.json`, 'utf8'));
  const full = fitToCamera(tr, { speedKmh: 56, belted: true, airbag: true }, { msPerFrame: [0.7, 0.8, 0.9, 1.0, 1.1, 1.25, 1.4, 1.6, 1.8, 2.0] });
  const k = full.params.msPerFrame; // the camera's frame rate: known in a real car
  console.log(`${v}: full fit -> ${k} ms/frame, pulse ${full.params.pulseMs} ms, error ${full.fitErrCm} cm`);
  out[v] = { msPerFrame: k, cuts: [] };
  for (const frac of [0.15, 0.25, 0.4, 0.55]) {
    const cut = full.moveStart + Math.round((tr.frames.length - full.moveStart) * frac);
    const r = fitToCamera(tr, { speedKmh: 56, belted: true, airbag: true }, { cutFrame: cut, msPerFrame: [k] });
    out[v].cuts.push({ cut, t: tr.frames[cut].t, predictErrCm: r.predictErrCm, match: r.match });
    console.log(`   camera dies at ${tr.frames[cut].t}s (${Math.round(frac * 100)}% into the crash): predicted the rest with ${r.predictErrCm} cm error -> match ${(r.match * 100).toFixed(0)}%`);
  }
}
fs.writeFileSync('pan2/track/fit-results.json', JSON.stringify(out, null, 1));
