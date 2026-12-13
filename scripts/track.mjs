// Free head tracker: finds the yellow target sticker on the dummy's head in every frame (ffmpeg raw frames, no APIs).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const [, , video, out, W0, T0, T1] = process.argv;
const W = Number(W0 || 270);
const probe = await new Promise((res) => { const p = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height,r_frame_rate', '-of', 'csv=p=0', video]); let s = ''; p.stdout.on('data', (d) => (s += d)); p.on('close', () => res(s.trim().split(',')) ); });
const [vw, vh, fr] = probe; const H = Math.round((W * vh) / vw / 2) * 2; const [a, b] = fr.split('/').map(Number); const fps = a / (b || 1);
const args = ['-v', 'error']; if (T0) args.push('-ss', T0); if (T1) args.push('-to', T1);
args.push('-i', video, '-vf', `scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-');
const ff = spawn('ffmpeg', args); const size = W * H * 3; let buf = Buffer.alloc(0); const frames = [];
const isYellow = (r, g, bb) => r > 170 && g > 140 && bb < 110 && r - bb > 90 && g - bb > 70 && Math.abs(r - g) < 90;
const isWhite = (r, g, bb) => r > 200 && g > 195 && bb > 190;
function analyze(px, i) {
  let n = 0, sx = 0, sy = 0; const pts = [];
  let white = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = (y * W + x) * 3, r = px[k], g = px[k + 1], bb = px[k + 2];
    if (isYellow(r, g, bb)) { n++; sx += x; sy += y; pts.push([x, y]); }
    if (isWhite(r, g, bb)) white++;
  }
  let head = null;
  if (n >= 6) {
    // robust centre: median, then mean of points within 25px of it
    const mx = pts.map((p) => p[0]).sort((p, q) => p - q)[pts.length >> 1], my = pts.map((p) => p[1]).sort((p, q) => p - q)[pts.length >> 1];
    const near = pts.filter((p) => Math.hypot(p[0] - mx, p[1] - my) < W * 0.09);
    if (near.length >= 5) head = { x: +(near.reduce((s, p) => s + p[0], 0) / near.length / W).toFixed(4), y: +(near.reduce((s, p) => s + p[1], 0) / near.length / H).toFixed(4), px: near.length };
  }
  return { i, t: +(i / fps).toFixed(3), head, white: +(white / (W * H)).toFixed(4) };
}
ff.stdout.on('data', (d) => { buf = Buffer.concat([buf, d]); while (buf.length >= size) { frames.push(analyze(buf.subarray(0, size), frames.length)); buf = buf.subarray(size); } });
ff.on('close', () => { fs.writeFileSync(out, JSON.stringify({ video, fps, W, H, frames })); const found = frames.filter((f) => f.head).length; console.log(`${video}: ${frames.length} frames, head found in ${found}`); });
