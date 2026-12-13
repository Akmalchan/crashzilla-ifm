// Frames after the camera "dies": green = where the head really was, red = where our simulation predicted it.
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
import { fitToCamera } from '../lib/fit.js';
const [, , v, cutT, k, out] = process.argv;
const tr = JSON.parse(fs.readFileSync(`pan2/track/${v}.json`, 'utf8'));
const cut = tr.frames.findIndex((f) => f.t >= Number(cutT));
const r = fitToCamera(tr, { speedKmh: 56, belted: true, airbag: true }, { cutFrame: cut, msPerFrame: [Number(k)] });
const after = tr.frames.filter((f) => f.i > cut && r.pred[f.i]);
const pick = [tr.frames[cut], ...Array.from({ length: 11 }, (_, j) => after[Math.round((j * (after.length - 1)) / 10)])];
const tmp = out.replace(/\.jpg$/, '_parts'); fs.mkdirSync(tmp, { recursive: true });
pick.forEach((f, j) => {
  const W = 270, H = tr.H; let vf = `scale=${W}:${H}`;
  const g = (x, y, c) => `,drawbox=x=${Math.round(x * W) - 7}:y=${Math.round(y * H) - 7}:w=14:h=14:color=${c}:t=3`;
  if (j === 0) vf += `,drawbox=x=0:y=0:w=${W}:h=${H}:color=yellow:t=6`; // last frame the camera saw
  vf += g(f.head.x, f.head.y, 'lime');
  if (j > 0) vf += g(r.pred[f.i].x, r.pred[f.i].y, 'red');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(f.t + (tr.t0 || 0)), '-i', tr.video, '-frames:v', '1', '-vf', vf, `${tmp}/${String(j).padStart(2, '0')}.png`]);
});
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', `${tmp}/%02d.png`, '-vf', 'tile=6x2', '-frames:v', '1', out]);
console.log(`${v}: cut ${cutT}s, predicted-after error ${r.predictErrCm} cm, match ${(r.match * 100).toFixed(0)}%`);
