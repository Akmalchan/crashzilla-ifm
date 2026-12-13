import { simulate } from '../public/physics.js';
import { simulate3d } from '../public/body3d.js';
const cases = [
  ['NCAP 56 belt+bag', { speedKmh: 56, belted: true, airbag: true }],
  ['56 no belt + bag', { speedKmh: 56, belted: false, airbag: true }],
  ['56 belt, no bag', { speedKmh: 56, belted: true, airbag: false }],
  ['56 no belt no bag', { speedKmh: 56, belted: false, airbag: false }],
  ['30 belt+bag', { speedKmh: 30, belted: true, airbag: true }],
];
const f = (r) => `HIC ${r.metrics.hic15.toFixed(0).padStart(5)} chest ${r.metrics.chestDeflMm.toFixed(0).padStart(3)}mm Nij ${r.metrics.nij.toFixed(2)} femur ${r.metrics.femurKN.toFixed(1)} torso ${r.metrics.maxTorsoTravelCm.toFixed(0)}cm | risk H${(r.risk.head*100).toFixed(0)} C${(r.risk.chest*100).toFixed(0)} N${(r.risk.neck*100).toFixed(0)} any ${(r.risk.joint*100).toFixed(0)}%`;
for (const [name, inp] of cases) { const t0 = performance.now(); const b = simulate3d(inp); const ms = performance.now() - t0; console.log(name.padEnd(18), '\n   old', f(simulate(inp)), '\n   3D ', f(b), `| ${ms.toFixed(0)}ms contacts ${JSON.stringify(b.contacts)}`); }
for (const deg of [30, 90, -90, 180]) { const b = simulate3d({ speedKmh: 56, directionDeg: deg }); console.log(`dir ${deg}°`.padEnd(18), '\n   3D ', f(b), `| headSide ${b.metrics.maxHeadSideCm.toFixed(0)}cm roll ${b.metrics.maxTorsoRollDeg.toFixed(0)}° neck ${b.metrics.maxNeckBendDeg.toFixed(0)}° door ${b.metrics.peakDoorKN.toFixed(1)}kN`, JSON.stringify(b.contacts)); }
