// 3D occupant crash simulation. Shared by browser and server.
//
// The body is a jointed chain in the car's frame (x forward, y up, z toward the driver's door):
//   pelvis P ── spine (rigid, hip joint with muscle spring) ── chest/T1 C ── neck (rigid, bending spring) ── head H
// The crash can come from any direction: 0° = frontal, 90° = driver-side door (near side),
// -90° = passenger side (far side), 180° = rear. Each step the body gets the crash's inertial
// push, then belt, airbag, steering wheel, door, side curtain, seat back and head rest push back.
// Injury numbers (HIC15, chest deflection, Nij, femur load) come out of the simulated motion and
// go through the same NHTSA risk curves as physics.js.

import { CURVES, hic, G } from './physics.js';

export const DEFAULTS3D = {
  speedKmh: 56,
  directionDeg: 0,
  pulseMs: 95,
  rebound: 0.12,
  belted: true,
  airbag: true,        // frontal airbag (fires when the hit is mostly frontal)
  curtain: true,       // side curtain airbag (fires when the hit is mostly from the side)
  age: 35,
  massKg: 78,
  heightM: 1.75,
  // optional: what the camera tells us (step 3 fits these)
  slackM: null,        // belt slack; null = default for belted/unbelted
};

const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z });
const add = (a, b) => v3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a, b) => v3(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a, s) => v3(a.x * s, a.y * s, a.z * s);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a) => Math.hypot(a.x, a.y, a.z);
const norm = (a) => { const l = len(a) || 1; return mul(a, 1 / l); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Run the 3D simulation. Same result shape as physics.simulate, plus `poses` and `contacts`. */
export function simulate3d(input = {}) {
  const p = { ...DEFAULTS3D, ...input };
  const dt = 2e-5, T = p.pulseMs / 1000, tEnd = 0.2;
  const v0 = p.speedKmh / 3.6, dv = v0 * (1 + p.rebound);
  const A = (dv * Math.PI) / (2 * T);
  const dir = (p.directionDeg * Math.PI) / 180;
  const front = Math.cos(dir), side = Math.sin(dir);         // components of the hit
  const pushDir = norm(v3(front, 0, side));                  // occupant is thrown toward the impact

  // body geometry scales with stature
  const s = p.heightM / 1.75;
  const Lt = 0.52 * s, Ln = 0.19 * s;
  const recline = 0.33; // rad: seated torso leans back ~19°
  const P0 = v3(0, 0, 0);
  const C0 = v3(-Lt * Math.sin(recline), Lt * Math.cos(recline), 0);
  const H0 = add(C0, v3(0.035 * s, Ln * 0.997, 0));
  const u0 = norm(sub(C0, P0)), w0 = norm(sub(H0, C0));

  // masses (78 kg male split by segment)
  const m = p.massKg / 78;
  const mP = 22 * m, mC = 44 * m, mH = 4.5;

  // restraint and contact parameters (frontal values match physics.js so the two agree on the NCAP case)
  const slack = p.slackM ?? (p.belted ? 0.025 : 0.6);
  const kBelt = 95000, cBelt = 900, limiter = 6200;
  const bagOn = p.airbag && front > 0.5, curtainOn = p.curtain && Math.abs(side) > 0.4;
  const bagFireMs = 15;
  const bagGap = 0.17, kBag = 42000, cBag = 1200, bagVent = 7500;
  const wheelGap = bagOn ? 0.42 : 0.30, kWheel = 600000;
  const doorGap = 0.20, kDoor = 450000;         // near-side door panel / window
  const consoleGap = 0.30, kConsole = 60000;    // far side: console + passenger seat (soft)
  const kSeatBack = 80000, kHeadRest = 30000, headRestGap = 0.06;
  const kHip = 2200, cHip = 120;                // spine bending (muscles + seat), N/m at the chest
  const kNeck = 7000, cNeck = 160;              // neck bending, N/m at the head (matches physics.js)

  let P = { ...P0 }, C = { ...C0 }, H = { ...H0 };
  let vP = v3(), vC = v3(), vH = v3();
  let prevVH = v3(), prevVC = v3(), outVH = v3(), outVC = v3(), pushSum = v3(), pushN = 0;

  const out = { t: [], car: [], chest: [], head: [], torsoX: [], headX: [], kneeF: [] };
  const poses = [], contacts = [];
  let peakBelt = 0, peakBag = 0, peakWheel = 0, peakDoor = 0, peakDoorChest = 0, peakConsole = 0, peakKnee = 0, peakFz = 0, peakMy = 0;
  let knee = 0, kv = 0; // knees to dash along the frontal axis (same as physics.js)

  const steps = Math.round(tEnd / dt);
  for (let n = 0; n <= steps; n++) {
    const t = n * dt;
    const aMag = t < T ? A * Math.sin((Math.PI * t) / T) : 0;
    const push = mul(pushDir, aMag); // inertial acceleration of the occupant, car frame
    const act = {};

    // --- forces on each point
    let FP = mul(push, mP), FC = mul(push, mC), FH = mul(push, mH);

    // pelvis: lap belt / seat (belted holds it, unbelted slides), knees to dash, seat back behind
    const dP = sub(P, P0);
    if (p.belted) {
      const r = Math.hypot(dP.x, dP.z);
      if (r > 0.02) { const f = Math.min(140000 * (r - 0.02), 9000) * (dot(vP, dP) < 0 ? 0.3 : 1); FP = add(FP, mul(v3(dP.x, 0, dP.z), -f / r)); act.lap = 1; }
    } else {
      FP = add(FP, mul(v3(vP.x, 0, vP.z), -60 * m)); // seat friction
    }
    if (dP.x < -0.01) FP.x += kSeatBack * (-0.01 - dP.x) + 1500 * Math.max(-vP.x, 0);
    if (dP.z > doorGap + 0.05) { const f = kDoor * (dP.z - doorGap - 0.05); FP.z -= f; peakDoor = Math.max(peakDoor, f); act.door = 1; }
    if (dP.z < -(consoleGap - 0.05)) FP.z += (kConsole * (-(consoleGap - 0.05) - dP.z) + 600 * Math.max(-vP.z, 0)) * (vP.z > 0 ? 0.25 : 1);

    // chest: shoulder belt, airbag, steering wheel, door, console, seat back
    const dC = sub(C, C0);
    if (dC.x > slack) {
      const f = Math.min(kBelt * (dC.x - slack) + cBelt * Math.max(vC.x, 0), limiter) * (vC.x < 0 ? 0.3 : 1);
      FC.x -= f; peakBelt = Math.max(peakBelt, f); act.belt = 1;
    }
    if (p.belted && Math.abs(dC.z) > slack + 0.03) {
      // shoulder belt holds lateral motion weakly (the shoulder can roll out of it)
      const f = Math.min(30000 * (Math.abs(dC.z) - slack - 0.03), 2500) * (vC.z * dC.z < 0 ? 0.3 : 1); FC.z -= Math.sign(dC.z) * f;
    }
    if (bagOn && t * 1000 > bagFireMs && dC.x > bagGap) {
      const f = Math.min(kBag * (dC.x - bagGap) + cBag * Math.max(vC.x, 0), bagVent) * (vC.x < 0 ? 0.25 : 1);
      FC.x -= f; peakBag = Math.max(peakBag, f); act.bag = 1;
    }
    if (dC.x > wheelGap) { const f = kWheel * (dC.x - wheelGap) + 4000 * Math.max(vC.x, 0); FC.x -= f; peakWheel = Math.max(peakWheel, f); act.wheel = 1; }
    if (dC.z > doorGap) { const f = kDoor * (dC.z - doorGap) + 3000 * Math.max(vC.z, 0); FC.z -= f; peakDoor = Math.max(peakDoor, f); peakDoorChest = Math.max(peakDoorChest, f); act.door = 1; }
    if (dC.z < -consoleGap) { const f = (4 * kConsole * (-consoleGap - dC.z) + 800 * Math.max(-vC.z, 0)) * (vC.z > 0 ? 0.25 : 1); FC.z += f; peakConsole = Math.max(peakConsole, f); act.console = 1; }
    if (dC.x < -0.03) { FC.x += kSeatBack * (-0.03 - dC.x) + 2500 * Math.max(-vC.x, 0); act.seat = 1; }

    // spine bending: the chest is pulled back toward the torso's resting direction
    const u = norm(sub(C, P));
    const bend = mul(sub(u, u0), Lt);
    const relVC = sub(vC, vP);
    const Fspine = add(mul(bend, -kHip), mul(sub(relVC, mul(u, dot(relVC, u))), -cHip));
    const spineAng = Math.acos(Math.max(-1, Math.min(1, dot(u, u0))));
    if (spineAng > 0.95) { const stop = mul(norm(bend), -60000 * (spineAng - 0.95) * Lt); FC = add(FC, stop); FP = sub(FP, stop); }
    FC = add(FC, Fspine); FP = sub(FP, Fspine);

    // neck bending: the head follows the torso; the neck resists bending away from that
    const rot = sub(u, u0); // how the torso has rotated
    const wDes = norm(add(w0, rot));
    const w = norm(sub(H, C));
    const relVH = sub(vH, vC);
    const neckDisp = mul(sub(w, wDes), Ln);
    const Fneck = add(mul(neckDisp, -kNeck), mul(sub(relVH, mul(w, dot(relVH, w))), -cNeck));
    const neckAng = Math.acos(Math.max(-1, Math.min(1, dot(w, wDes))));
    let Fhead = neckAng > 1.05 ? add(Fneck, mul(norm(neckDisp), -40000 * (neckAng - 1.05) * Ln)) : Fneck; // everything acting on the head except the push and the rigid neck link
    // head contacts
    const dH = sub(H, H0);
    const headFwd = dH.x; // forward travel of the head relative to its resting spot
    if (bagOn && t * 1000 > bagFireMs && headFwd > bagGap + 0.08) {
      const f = Math.min(20000 * (headFwd - bagGap - 0.08) + 150 * Math.max(vH.x, 0), 1900) * (vH.x < 0 ? 0.25 : 1); Fhead = add(Fhead, v3(-f, 0, 0)); act.headBag = 1;
    }
    if (headFwd > wheelGap + 0.1) { const f = Math.min(160000 * (headFwd - wheelGap - 0.1) + 400 * Math.max(vH.x, 0), 18000); Fhead = add(Fhead, v3(-f, 0, 0)); act.headWheel = 1; }
    const headSide = dH.z;
    if (headSide > doorGap - 0.04) {
      const pen = headSide - (doorGap - 0.04);
      const f = curtainOn ? Math.min(25000 * pen + 120 * Math.max(vH.z, 0), 3200) : Math.min(260000 * pen + 600 * Math.max(vH.z, 0), 16000);
      Fhead = add(Fhead, v3(0, 0, -f)); act[curtainOn ? 'curtain' : 'window'] = 1;
    }
    if (headSide < -0.55) { Fhead = add(Fhead, v3(0, 0, Math.min(30000 * (-0.55 - headSide) + 200 * Math.max(-vH.z, 0), 5000))); act.farSide = 1; }
    if (headFwd < -headRestGap) { Fhead = add(Fhead, v3(Math.min(kHeadRest * (-headRestGap - headFwd) + 250 * Math.max(-vH.x, 0), 2500), 0, 0)); act.headRest = 1; }
    FH = add(FH, Fhead); FC = sub(FC, neckAng > 1.05 ? add(Fneck, sub(Fhead, Fneck)) : Fneck);

    // --- integrate, then hold the spine and neck at their lengths (position-based constraints)
    vP = add(vP, mul(FP, dt / mP)); vC = add(vC, mul(FC, dt / mC)); vH = add(vH, mul(FH, dt / mH));
    let nP = add(P, mul(vP, dt)), nC = add(C, mul(vC, dt)), nH = add(H, mul(vH, dt));
    for (let it = 0; it < 4; it++) {
      for (const [a, b, L, ma, mb] of [[0, 1, Lt, mP, mC], [1, 2, Ln, mC, mH]]) {
        const pa = a === 0 ? nP : nC, pb = b === 1 ? nC : nH;
        const d = sub(pb, pa), l = len(d) || 1, e = (l - L) / l;
        const wa = 1 / ma, wb = 1 / mb, k = e / (wa + wb);
        const ca = mul(d, k * wa), cb = mul(d, -k * wb);
        if (a === 0) nP = add(nP, ca); else nC = add(nC, ca);
        if (b === 1) nC = add(nC, cb); else nH = add(nH, cb);
      }
    }
    vP = mul(sub(nP, P), 1 / dt); vC = mul(sub(nC, C), 1 / dt); vH = mul(sub(nH, H), 1 / dt);
    P = nP; C = nC; H = nH;

    // absolute accelerations (car frame accel minus the car's own deceleration = occupant's real accel)
    const aHrel = mul(sub(vH, prevVH), 1 / dt), aCrel = mul(sub(vC, prevVC), 1 / dt);
    prevVH = vH; prevVC = vC; pushSum = add(pushSum, push); pushN++;
    const aHabs = sub(aHrel, push), aCabs = sub(aCrel, push);

    // neck loads: force the neck puts on the head = mH·a_head − (contacts on the head)
    const contactOnHead = sub(Fhead, Fneck);
    const Fn = sub(mul(aHabs, mH), contactOnHead);
    const wNow = norm(sub(H, C));
    const axial = dot(Fn, wNow), shear = len(sub(Fn, mul(wNow, axial)));
    const bendAngle = Math.acos(Math.max(-1, Math.min(1, dot(wNow, norm(add(w0, sub(norm(sub(C, P)), u0)))))));
    const My = shear * 0.035 + bendAngle * 85;
    if (t > 0.004) { peakFz = Math.max(peakFz, Math.abs(axial)); peakMy = Math.max(peakMy, My); }

    // knees (frontal part of the hit only), same sub-model as physics.js
    const aFront = aMag * Math.max(front, 0);
    const kneeGap = p.belted ? 0.12 : 0.09, kKnee = p.belted ? 70000 : 260000, mLeg = 13;
    let Fk = 0;
    if (knee > kneeGap) Fk = kKnee * (knee - kneeGap) + 1500 * Math.max(kv, 0);
    const pelvisHold = p.belted ? Math.max(0, 90000 * (knee - 0.03)) : 0;
    kv += (aFront - (Fk + pelvisHold) / mLeg) * dt; knee += kv * dt;
    peakKnee = Math.max(peakKnee, Fk);

    if (n % 50 === 0) { // every 1 ms
      const ms = t * 1000;
      out.t.push(ms);
      out.car.push(aMag / G);
      const pAvg = pushN ? mul(pushSum, 1 / pushN) : push;
      const aH1 = sub(mul(sub(vH, outVH), 1 / (pushN * dt || 1)), pAvg), aC1 = sub(mul(sub(vC, outVC), 1 / (pushN * dt || 1)), pAvg);
      outVH = vH; outVC = vC; pushSum = v3(); pushN = 0;
      out.chest.push(t > 0.002 ? len(aC1) / G : 0);
      out.head.push(t > 0.002 ? len(aH1) / G : 0);
      out.torsoX.push(C.x - C0.x);
      out.headX.push((H.x - C.x) - (H0.x - C0.x));
      out.kneeF.push(Fk / 1000);
      const ut = norm(sub(C, P)), wt = norm(sub(H, C));
      poses.push({
        t: ms,
        P: [P.x, P.y, P.z], C: [C.x, C.y, C.z], H: [H.x, H.y, H.z],
        // torso pitch (forward +) and roll (toward door +), neck pitch/roll relative to the torso
        torsoPitch: wrap(Math.atan2(ut.x, ut.y) - Math.atan2(u0.x, u0.y)), torsoRoll: wrap(Math.atan2(ut.z, ut.y)),
        neckPitch: wrap(Math.atan2(wt.x, wt.y) - Math.atan2(ut.x, ut.y) - (Math.atan2(w0.x, w0.y) - Math.atan2(u0.x, u0.y))), neckRoll: wrap(Math.atan2(wt.z, wt.y) - Math.atan2(ut.z, ut.y)),
        neckBend: Math.acos(Math.max(-1, Math.min(1, dot(wt, norm(add(w0, sub(ut, u0))))))),
        bag: bagOn ? Math.min(1, Math.max(0, (ms - bagFireMs) / 18)) : 0,
        curtain: curtainOn ? Math.min(1, Math.max(0, (ms - 8) / 15)) : 0,
      });
      contacts.push(Object.keys(act));
    }
  }

  const hic15 = hic(out.t, out.head, 15);
  const chestG3ms = clip3(out.t, out.chest);
  const chestDefl = Math.min(peakBelt / 260 + peakBag / 1400 + peakWheel / 420 + peakDoorChest / 900 + peakConsole / 1100, 110);
  const nij = peakFz / 6806 + peakMy / 310;
  const femurKN = peakKnee / 1000;
  const risk = {
    head: CURVES.head.f(hic15),
    chest: CURVES.chest.f(chestDefl, p.age),
    neck: CURVES.neck.f(nij),
    femur: CURVES.femur.f(femurKN),
  };
  risk.joint = 1 - (1 - risk.head) * (1 - risk.chest) * (1 - risk.neck) * (1 - risk.femur);

  // what hit what, and when (first contact time per surface)
  const firsts = {};
  contacts.forEach((c, i) => c.forEach((k) => { if (firsts[k] == null) firsts[k] = out.t[i]; }));
  const maxOf = (f) => Math.max(...poses.map(f));

  return {
    input: p,
    series: out,
    poses,
    contacts: firsts,
    metrics: {
      deltaVKmh: dv * 3.6,
      peakCarG: A / G,
      peakChestG: Math.max(...out.chest),
      chestG3ms,
      peakHeadG: Math.max(...out.head),
      hic15,
      chestDeflMm: chestDefl,
      nij,
      femurKN,
      maxTorsoTravelCm: Math.max(...out.torsoX) * 100,
      maxHeadForwardCm: maxOf((q) => q.H[0] - H0.x) * 100,
      maxHeadSideCm: maxOf((q) => Math.abs(q.H[2])) * 100,
      maxNeckBendDeg: maxOf((q) => q.neckBend) * 180 / Math.PI,
      maxTorsoRollDeg: maxOf((q) => Math.abs(q.torsoRoll)) * 180 / Math.PI,
      peakDoorKN: peakDoor / 1000,
      stoppingDistanceCm: (v0 * T * (2 / Math.PI) + v0 * T * 0.5) * 100,
    },
    risk,
  };
}

function clip3(tMs, aG) {
  let best = 0;
  for (let i = 0; i < tMs.length; i++) {
    let j = i, min = Infinity;
    while (j < tMs.length && tMs[j] - tMs[i] <= 3) { min = Math.min(min, aG[j]); j++; }
    if (tMs[j - 1] - tMs[i] >= 2.9) best = Math.max(best, min);
  }
  return best;
}
