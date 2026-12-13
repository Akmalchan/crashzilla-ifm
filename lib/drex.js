// Drex (Nace) client + the per-frame camera questions. Shared by server.js and the clip factory.
export const NACE = 'https://console.nace.ai/v1/systemone';

export async function drex(body) {
  const key = process.env.NACE_API_KEY;
  if (!key) throw new Error('NACE_API_KEY missing');
  const t0 = performance.now();
  const r = await fetch(NACE, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const ms = performance.now() - t0;
  const json = await r.json();
  if (!r.ok) throw new Error(`Drex ${r.status}: ${JSON.stringify(json.error ?? json).slice(0, 300)}`);
  return { ...json, roundTripMs: ms };
}

export const FRAME_Q = {
  phase: {
    type: 'choice', instructions: 'Image 1 is from an in-cabin camera watching the driver. What moment of a crash is this?',
    criteria: {
      before: 'Driver sitting upright, normal driving, nothing deployed',
      impact: 'Crash starting: body beginning to move forward, airbag starting to inflate',
      peak: 'Peak load: head or chest pressed into the airbag, steering wheel or belt',
      rebound: 'Driver moving back into the seat after the hit, airbag deflating',
    },
  },
  airbag: { type: 'noul', instructions: 'Has a frontal airbag deployed in front of the driver?' },
  belt: { type: 'noul', instructions: 'Is the driver wearing a shoulder seat belt across the chest?' },
  head_contact: { type: 'choice', instructions: "What is the driver's head hitting or closest to hitting?", criteria: { none: 'Nothing, head is free', airbag: 'The inflated airbag', steering_wheel: 'The steering wheel or dashboard', side_window: 'The side window or pillar', roof: 'The roof' } },
  lean: { type: 'score', instructions: "How far has the driver's upper body been thrown forward from the seat back?", criteria: ['not at all', 'slightly', 'moderately', 'far', 'extremely, fully folded forward'] },
  violence: { type: 'score', instructions: "How violent is the motion of the driver's body in this frame?", criteria: ['none', 'mild', 'moderate', 'serious', 'severe', 'extreme'] },
};

export const readFrame = (image) => drex({ model: 'drex-max-v1.1', images: [image], state: 'Image 1 is one frame from an in-cabin camera that watches the driver of a car.', questions: FRAME_Q });

/** Turn per-frame Drex answers into one reading of the crash (same rules as the dashboard's scan()). */
export function summarizeFrames(ok) {
  const P = (f, k) => f.a.phase.probabilities[k] ?? 0;
  const impact = ok.find((f) => P(f, 'impact') + P(f, 'peak') > 0.5) ?? ok[0];
  const peak = ok.reduce((m, f) => (f.a.lean.score + P(f, 'peak') > m.a.lean.score + P(m, 'peak') ? f : m));
  const crash = ok.filter((f) => f.t >= impact.t);
  const avg = (arr, fn) => arr.reduce((s, f) => s + fn(f), 0) / Math.max(1, arr.length);
  const contact = {};
  for (const f of crash) for (const [k, p] of Object.entries(f.a.head_contact.probabilities)) if (k !== 'none') contact[k] = (contact[k] ?? 0) + p;
  const hc = Object.entries(contact).sort((x, y) => y[1] - x[1])[0] ?? ['none', 0];
  return {
    airbag: avg(crash, (f) => f.a.airbag.noul) > 0.5,
    airbagP: avg(crash, (f) => f.a.airbag.noul),
    belt: avg(ok, (f) => f.a.belt.noul) > 0.5,
    beltP: avg(ok, (f) => f.a.belt.noul),
    headContact: hc[0],
    lean: Math.round(peak.a.lean.score),
    impactT: impact.t,
  };
}
