// Fit the 3D body simulation to what the real camera saw, then let it continue past a cut-off.
// The camera gives the head's position in the image, frame by frame (scripts/track2.mjs).
// We search crash parameters (pulse length, belt slack) and the video's time scale (high-speed
// footage: ms per frame), and map the simulated head motion into the image with a similarity
// transform (scale + rotation), solved in closed form. Only frames before `cutT` are used to fit.
import { simulate3d } from './body3d.js';

function headSeries(sim) {
  const H0 = sim.poses[0].H;
  return sim.poses.map((q) => ({ t: q.t, dx: q.H[0] - H0[0], dy: q.H[1] - H0[1], dz: q.H[2] - H0[2] }));
}

// image displacement (du, dv) ≈ s·R(θ)·(dx, -dy)   [image y grows downward]
function solveSimilarity(pairs) {
  let sxx = 0, sxy = 0, n2 = 0;
  for (const { a, b } of pairs) { // a = sim (x, y), b = image (u, v); complex least squares b ≈ c·a
    sxx += a.x * b.u + a.y * b.v; sxy += a.x * b.v - a.y * b.u; n2 += a.x * a.x + a.y * a.y;
  }
  if (n2 === 0) return { re: 0, im: 0 };
  return { re: sxx / n2, im: sxy / n2 };
}
const apply = (c, a) => ({ u: c.re * a.x - c.im * a.y, v: c.im * a.x + c.re * a.y });

export function fitToCamera(track, baseInput = {}, opts = {}) {
  const frames = track.frames;
  const W = track.W, H = track.H;
  const base = frames.slice(0, 8);
  const u0 = base.reduce((s, f) => s + f.head.x, 0) / base.length, v0 = base.reduce((s, f) => s + f.head.y, 0) / base.length;
  // image displacement in "frame widths" (aspect-correct)
  const obs = frames.map((f) => ({ i: f.i, u: f.head.x - u0, v: (f.head.y - v0) * (H / W) }));
  const disp = obs.map((o) => Math.hypot(o.u, o.v));
  const moveStart = Math.max(0, disp.findIndex((d) => d > 0.008));
  const cutI = opts.cutFrame ?? frames.length - 1;

  const pulses = opts.pulses ?? [80, 95, 110, 125];
  const slacks = opts.slacks ?? [0.01, 0.025, 0.05];
  const msPerFrame = opts.msPerFrame ?? [0.7, 0.8, 0.9, 1.0, 1.1, 1.25, 1.4, 1.6];
  let best = null;
  for (const pulseMs of pulses) for (const slackM of slacks) {
    const sim = simulate3d({ ...baseInput, pulseMs, slackM });
    const hs = headSeries(sim);
    const simStart = hs.findIndex((h) => Math.hypot(h.dx, h.dy) > 0.004); // ms the sim head starts moving
    for (const k of msPerFrame) for (let shift = -6; shift <= 6; shift += 2) {
      // video frame i  ↔  sim time  simStart + (i - moveStart)·k + shift
      const at = (i) => { const t = simStart + (i - moveStart) * k + shift; if (t < 0 || t > hs.length - 1) return null; const a = Math.floor(t), w = t - a, A = hs[a], B = hs[Math.min(hs.length - 1, a + 1)]; return { x: A.dx + (B.dx - A.dx) * w, y: -(A.dy + (B.dy - A.dy) * w) }; };
      const pairs = [];
      for (const o of obs) { if (o.i > cutI) break; const a = at(o.i); if (a) pairs.push({ a, b: o }); }
      if (pairs.length < 10) continue;
      const c = solveSimilarity(pairs);
      if (c.re <= 0) continue; // forward in the car must map to the forward direction seen at the start
      let err = 0; for (const { a, b } of pairs) { const p = apply(c, a); err += (p.u - b.u) ** 2 + (p.v - b.v) ** 2; }
      const rms = Math.sqrt(err / pairs.length);
      if (!best || rms < best.rms) best = { rms, pulseMs, slackM, msPerFrame: k, shift, c, simStart, sim };
    }
  }
  if (!best) return null;
  // predictions for every frame (fit part and continuation)
  const hs = headSeries(best.sim);
  const pred = obs.map((o) => {
    const t = best.simStart + (o.i - moveStart) * best.msPerFrame + best.shift;
    if (t < 0 || t > hs.length - 1) return null;
    const a = Math.floor(t), w = t - a, A = hs[a], B = hs[Math.min(hs.length - 1, a + 1)];
    const p = apply(best.c, { x: A.dx + (B.dx - A.dx) * w, y: -(A.dy + (B.dy - A.dy) * w) });
    return { i: o.i, simT: t, x: u0 + p.u, y: v0 + p.v * (W / H) };
  });
  // how well the continuation (frames after the cut) matches the real hidden frames
  const after = obs.filter((o) => o.i > cutI && pred[o.i]);
  const peak = Math.max(...disp.slice(moveStart)) || 1;
  const errAfter = after.length ? Math.sqrt(after.reduce((s, o) => s + ((pred[o.i].x - u0) - o.u) ** 2 + ((pred[o.i].y - v0) * (H / W) - o.v) ** 2, 0) / after.length) : null;
  const errBefore = best.rms;
  // metres per frame-width (from the similarity scale), so errors can be read in cm
  const mPerUnit = 1 / Math.hypot(best.c.re, best.c.im);
  return {
    params: { pulseMs: best.pulseMs, slackM: best.slackM, msPerFrame: best.msPerFrame, shift: best.shift },
    moveStart, cutFrame: cutI,
    fitErrCm: +(errBefore * mPerUnit * 100).toFixed(1),
    predictErrCm: errAfter == null ? null : +(errAfter * mPerUnit * 100).toFixed(1),
    match: errAfter == null ? null : Math.max(0, +(1 - errAfter / peak).toFixed(3)), // 1 = perfect, relative to the head's full travel
    pred,
    sim: best.sim,
  };
}
