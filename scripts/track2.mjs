// Template tracker: follows a patch (the dummy's head) from a start point, frame by frame. Free, local.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const [, , video, out, x0, y0, T0, T1] = process.argv;
const W = 270;
const probe = await new Promise((res) => { const p = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height,r_frame_rate', '-of', 'csv=p=0', video]); let s = ''; p.stdout.on('data', (d) => (s += d)); p.on('close', () => res(s.trim().split(','))); });
const [vw, vh, fr] = probe; const H = Math.round((W * vh) / vw / 2) * 2; const [a, b] = fr.split('/').map(Number); const fps = a / (b || 1);
const args = ['-v', 'error']; if (T0) args.push('-ss', T0); if (T1) args.push('-to', T1);
args.push('-i', video, '-vf', `scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-');
const R = 11, S = 16; // patch half-size, search radius (px at W=270)
let cx = Math.round(Number(x0) * W), cy = Math.round(Number(y0) * H);
let tpl = null, first = null;
const frames = [];
const patch = (px, x, y) => { const p = new Float32Array((2 * R + 1) ** 2 * 3); let k = 0; for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const xx = Math.min(W - 1, Math.max(0, x + dx)), yy = Math.min(H - 1, Math.max(0, y + dy)); const o = (yy * W + xx) * 3; p[k++] = px[o]; p[k++] = px[o + 1]; p[k++] = px[o + 2]; } return p; };
function step(px) {
  if (!tpl) { tpl = patch(px, cx, cy); first = tpl.slice(); return { x: cx, y: cy, score: 0 }; }
  let best = Infinity, bx = cx, by = cy;
  for (let dy = -S; dy <= S; dy++) for (let dx = -S; dx <= S; dx++) {
    const x = cx + dx, y = cy + dy; if (x < R || y < R || x >= W - R || y >= H - R) continue;
    let ssd = 0, k = 0;
    for (let qy = -R; qy <= R; qy += 2) for (let qx = -R; qx <= R; qx += 2) { const o = ((y + qy) * W + (x + qx)) * 3; const t = (((qy + R) * (2 * R + 1)) + (qx + R)) * 3;
      const d0 = px[o] - (0.7 * tpl[t] + 0.3 * first[t]), d1 = px[o + 1] - (0.7 * tpl[t + 1] + 0.3 * first[t + 1]), d2 = px[o + 2] - (0.7 * tpl[t + 2] + 0.3 * first[t + 2]); ssd += d0 * d0 + d1 * d1 + d2 * d2; k++; }
    // mild preference for small moves
    ssd = ssd / k + 4 * (dx * dx + dy * dy);
    if (ssd < best) { best = ssd; bx = x; by = y; }
  }
  cx = bx; cy = by;
  const now = patch(px, cx, cy); for (let i = 0; i < tpl.length; i++) tpl[i] = 0.75 * tpl[i] + 0.25 * now[i];
  return { x: cx, y: cy, score: Math.round(best) };
}
const size = W * H * 3; let buf = Buffer.alloc(0);
const ff = spawn('ffmpeg', args);
ff.stdout.on('data', (d) => { buf = Buffer.concat([buf, d]); while (buf.length >= size) { const r = step(buf.subarray(0, size)); frames.push({ i: frames.length, t: +(frames.length / fps).toFixed(3), head: { x: +(r.x / W).toFixed(4), y: +(r.y / H).toFixed(4) }, score: r.score }); buf = buf.subarray(size); } });
ff.on('close', () => { fs.writeFileSync(out, JSON.stringify({ video, fps, W, H, t0: Number(T0 || 0), frames })); console.log(`${video}: ${frames.length} frames tracked`); });
