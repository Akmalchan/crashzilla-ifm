// Re-run the physics check on an existing run's videos (no new PAN 2 generations).
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { readVideo, check, expectation } from '../lib/reconstruct.js';
const id = process.argv[2];
const st = JSON.parse(fs.readFileSync(`public/pan2/${id}/run.json`, 'utf8'));
const exp = expectation(st.input);
const frames = (dir) => fs.readdirSync(dir).filter(f => /^f\d+\.jpg$/.test(f)).sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1))).map((f, i, arr) => ({ t: +(((i + 0.5) * 5) / arr.length).toFixed(2), file: path.join(dir, f) }));
const jobs = [];
for (const v of st.versions) {
  for (const sub of ['', 'fixed']) {
    const dir = path.join('public/pan2', id, `v${v.i}`, sub, 'frames');
    if (fs.existsSync(dir)) jobs.push(readVideo(frames(dir), `${v.prompt} ${exp.text}`).then(r => ({ v: v.i, sub: sub || 'first', c: check(r, exp) })));
  }
}
for (const { v, sub, c } of await Promise.all(jobs)) {
  console.log(`v${v} ${sub}: ${c.verdict} ${(c.agreement * 100).toFixed(0)}%`);
  for (const k of c.checks) console.log(`   ${k.pass ? 'ok ' : 'BAD'} ${k.label} | exp ${k.expected} | saw ${k.observed}`);
}
