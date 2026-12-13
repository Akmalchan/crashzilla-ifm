// Draw the tracked head point on sample frames so we can see if tracking is right.
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const [, , json, out, n0, t0] = process.argv; const d = JSON.parse(fs.readFileSync(json, 'utf8')); const n = Number(n0 || 12);
const fr = d.frames; const pick = Array.from({ length: n }, (_, k) => fr[Math.min(fr.length - 1, Math.round((k * (fr.length - 1)) / (n - 1)))]);
const tmp = out.replace(/\.jpg$/, '_parts'); fs.mkdirSync(tmp, { recursive: true });
pick.forEach((f, k) => {
  const W = 270, H = d.H; let vf = `scale=${W}:${H}`;
  if (f.head) { const x = Math.round(f.head.x * W) - 7, y = Math.round(f.head.y * H) - 7; vf += `,drawbox=x=${x}:y=${y}:w=14:h=14:color=lime:t=3`; }
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(Number(t0 || 0) + f.t), '-i', d.video, '-frames:v', '1', '-vf', vf, `${tmp}/${String(k).padStart(2, '0')}.png`]);
});
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', `${tmp}/%02d.png`, '-vf', `tile=${Math.min(6, n)}x${Math.ceil(n / 6)}`, '-frames:v', '1', out]);
console.log(pick.map((f) => `${f.t}s:${f.head ? `${f.head.x},${f.head.y}` : '-'}`).join('  '));
