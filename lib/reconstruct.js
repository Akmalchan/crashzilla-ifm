// PAN 2 fills the missing cabin camera; our physics keeps it honest.
// Pipeline per run: crash data + one cabin photo -> N imagined crash videos (FastPAN2)
// -> Claude reads each video frame by frame -> compared with our occupant physics
// -> impossible videos are rejected; fixable ones get a physics-corrected caption and are re-rendered.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { simulate } from '../public/physics.js';
import { uploadImage, generate } from './pan2.js';

const run = promisify(execFile);
const claude = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
const VISION_MODEL = process.env.VISION_MODEL || 'claude-opus-5-5';
const OUT = path.resolve('public/pan2');
const SECONDS = 5;
const IMPACT_S = 1;
const LEAN = ['none', 'slight', 'moderate', 'far', 'extreme'];

export const PRESETS = {
  tesla: { file: 'pan2/frames/cabin_pre_169.jpg', car: 'Tesla Model 3' },
  mercedes: { file: 'pan2/frames/mercedes_pre_169.jpg', car: 'Mercedes C-Class' },
  prius: { file: 'pan2/frames/prius_pre_169.jpg', car: 'Toyota Prius c' },
};

const runs = new Map(); // id -> run state (also mirrored to public/pan2/<id>/run.json)

// ---------------------------------------------------------------- physics expectation
export function expectation(input) {
  const sim = simulate(input);
  const s = sim.series;
  const wheelGap = sim.input.airbag ? 0.42 : 0.3;
  const headReach = Math.max(...s.torsoX.map((x, i) => x + s.headX[i]));
  const torsoCm = sim.metrics.maxTorsoTravelCm;
  const lean = torsoCm < 12 ? 1 : torsoCm < 28 ? 2 : torsoCm < 45 ? 3 : 4;
  const headContact = sim.input.airbag ? 'airbag' : headReach > wheelGap + 0.1 ? 'steering_wheel' : 'none';
  return {
    sim,
    airbag: sim.input.airbag,
    belted: sim.input.belted,
    lean,
    headContact,
    staysInSeat: sim.input.belted,
    torsoCm,
    text: [
      `${sim.input.speedKmh} km/h full frontal impact, ${sim.input.belted ? 'belted' : 'UNBELTED'}, frontal airbag ${sim.input.airbag ? 'fires' : 'does NOT fire'}.`,
      `Physics: torso travels ${torsoCm.toFixed(0)} cm forward (${LEAN[lean]} lean), head ${headContact === 'none' ? 'hits nothing' : 'hits the ' + headContact.replace('_', ' ')}, ` +
        `${sim.input.belted ? 'belt keeps the pelvis in the seat' : 'body can slide out of the seat'}. Frontal crash: side curtain airbags stay stowed.`,
    ].join(' '),
  };
}

// ---------------------------------------------------------------- prompts
export function crashPrompt(input, car) {
  const belt = input.belted ? 'wearing a seatbelt' : 'with NO seatbelt';
  const bag = input.airbag
    ? 'the steering-wheel airbag inflates in front of the dummy and the head sinks into it'
    : 'NO airbag inflates anywhere in the car';
  return (
    `Inside a ${car} during a ${input.speedKmh} km/h frontal crash into a concrete wall, filmed by a camera fixed behind the driver seat. ` +
    `A red crash-test dummy ${belt} sits in the driver seat holding the steering wheel. ` +
    `At ${IMPACT_S} second the car hits the wall: the whole cabin jolts, the dummy is thrown forward, ${bag}, ` +
    `${input.belted ? 'the seatbelt locks across the chest and holds the pelvis in the seat, then the body rebounds into the seat' : 'the chest strikes the steering wheel and the dummy keeps moving forward'}. ` +
    `The dummy stays one solid body with a short rigid neck. Static camera mounted to the car, no cuts.`
  );
}

// ---------------------------------------------------------------- video -> frames -> Claude
export async function extractFrames(mp4, dir, n = 10) {
  await mkdir(dir, { recursive: true });
  const times = Array.from({ length: n }, (_, i) => +(((i + 0.5) * SECONDS) / n).toFixed(2));
  await Promise.all(
    times.map((t, i) =>
      run('ffmpeg', ['-v', 'error', '-y', '-ss', String(t), '-i', mp4, '-frames:v', '1', '-vf', 'scale=624:-2', path.join(dir, `f${i}.jpg`)]),
    ),
  );
  return times.map((t, i) => ({ t, file: path.join(dir, `f${i}.jpg`) }));
}

const READ_SPEC = `Return ONE JSON object, no prose:
{"frames":[{"t":number,"belt_visible":boolean,"front_airbag":boolean,"side_curtain_airbag":boolean,"lean":0-4,"head_contact":"none|airbag|steering_wheel|windshield|side_window|roof","in_seat":boolean,"neck_length_ratio":number}],
 "impact_t":number,
 "violations":[{"t":number,"type":"anatomy|scene","severity":"major|minor","what":string}],
 "summary":string}
lean: 0 none, 1 slight, 2 moderate, 3 far (chest near wheel), 4 extreme (folded over the wheel / out of seat).
belt_visible: a seatbelt strap is visible across the dummy's shoulder or chest in this frame.
neck_length_ratio: visible neck length in this frame divided by its length in the first frame (1.0 = unchanged).
impact_t: first time the cabin jolts or the body starts moving forward.

What is NOT a violation (expected in a real frontal crash, do not list):
- the head flexing forward and exposing more of the neck, up to about 1.4x its resting length
- the view through the windshield changing as the car reaches and hits the wall, glass cracking, dust
- the camera shaking with the cabin; loose cords or straps swinging; screens changing
- a seatbelt that was hidden behind the seat becoming visible, when the plan says the occupant is belted
- an impact a little earlier or later than planned (timing is scored separately)
- anything the crash plan below says should happen (including "no airbag" when the plan says none fires)
Violations to report:
- anatomy MAJOR: neck longer than ~1.5x resting length, body parts detaching, merging into the car, passing through solid objects, limbs bending impossibly, dummy turning into a human or changing body
- scene MAJOR: objects that matter for the crash appearing or vanishing (airbags, seatbelt, steering wheel, a second person), the cabin changing into a different car
- anything else odd = minor.`;

export async function readVideo(frames, plan) {
  if (!claude) throw new Error('ANTHROPIC_API_KEY missing');
  const content = [];
  for (const f of frames) {
    content.push({ type: 'text', text: `t = ${f.t} s` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: (await readFile(f.file)).toString('base64') } });
  }
  content.push({
    type: 'text',
    text: `These are ${frames.length} frames, in order, from one AI-generated video of a car crash seen from a camera behind the driver seat (a crash-test dummy is driving). Read what happens in every frame.\n\nCrash plan the video was asked to show: ${plan}\n\n${READ_SPEC}`,
  });
  const msg = await claude.messages.create({ model: VISION_MODEL, max_tokens: 4000, messages: [{ role: 'user', content }] });
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
}

// ---------------------------------------------------------------- physics check
export function check(read, exp) {
  const fr = read.frames ?? [];
  const after = fr.filter((f) => f.t >= (read.impact_t ?? IMPACT_S) - 0.05);
  const any = (fn) => after.some(fn);
  const maxLean = Math.max(0, ...after.map((f) => f.lean ?? 0));
  const contacts = after.map((f) => f.head_contact).filter((c) => c && c !== 'none');
  const mainContact = contacts.sort((a, b) => contacts.filter((c) => c === b).length - contacts.filter((c) => c === a).length)[0] ?? 'none';
  const sawFrontBag = any((f) => f.front_airbag);
  const sawCurtain = any((f) => f.side_curtain_airbag);
  const leftSeat = any((f) => f.in_seat === false);
  const beltSeen = fr.filter((f) => f.belt_visible).length > fr.length / 2;
  const viol = read.violations ?? [];
  const major = (type) => viol.filter((x) => x.type === type && x.severity === 'major');
  const neck = Math.max(1, ...fr.map((f) => Number(f.neck_length_ratio) || 1));
  const anatomy = major('anatomy');
  const scene = major('scene');
  const checks = [
    {
      id: 'neck', label: 'Neck stretch (physics allows ~1.4×)', hard: true,
      expected: '≤ 1.5× resting length', observed: `${neck.toFixed(1)}×`, pass: neck <= 1.5,
    },
    {
      id: 'anatomy', label: 'Body stays one solid body', hard: true,
      expected: 'nothing detaches or passes through the car', observed: anatomy.length ? anatomy.map((x) => `${x.what} (${x.t}s)`).join('; ') : 'ok',
      pass: !anatomy.length,
    },
    {
      id: 'scene', label: 'Nothing important appears or vanishes', hard: true,
      expected: 'same cabin, same objects', observed: scene.length ? scene.map((x) => `${x.what} (${x.t}s)`).join('; ') : 'ok',
      pass: !scene.length,
    },
    {
      id: 'airbag', label: 'Frontal airbag', hard: true,
      expected: exp.airbag ? 'fires' : 'does not fire', observed: sawFrontBag ? 'fires' : 'does not fire',
      pass: sawFrontBag === exp.airbag,
    },
    {
      id: 'belt', label: 'Seatbelt matches the crash data', hard: true,
      expected: exp.belted ? 'belt worn (may be hidden behind the seat)' : 'no belt', observed: beltSeen ? 'belt visible' : 'no belt visible',
      pass: exp.belted ? true : !beltSeen,
    },
    {
      id: 'curtain', label: 'Side curtain airbag (frontal crash)', hard: true,
      expected: 'stays stowed', observed: sawCurtain ? 'deployed' : 'stowed', pass: !sawCurtain,
    },
    {
      id: 'lean', label: 'How far the torso is thrown', hard: false,
      expected: `${LEAN[exp.lean]} (${exp.torsoCm.toFixed(0)} cm)`, observed: LEAN[maxLean] ?? String(maxLean),
      pass: Math.abs(maxLean - exp.lean) <= 1,
    },
    {
      id: 'head', label: 'What the head hits', hard: false,
      expected: exp.headContact.replace('_', ' '), observed: mainContact.replace('_', ' '),
      pass: exp.headContact === 'none' ? true : mainContact === exp.headContact || (exp.headContact === 'steering_wheel' && mainContact === 'windshield'),
    },
    {
      id: 'seat', label: 'Pelvis stays in the seat', hard: false,
      expected: exp.staysInSeat ? 'stays in seat' : 'may leave seat', observed: leftSeat ? 'leaves seat' : 'stays in seat',
      pass: exp.staysInSeat ? !leftSeat : true,
    },
    {
      id: 'timing', label: 'Impact time', hard: false,
      expected: `${IMPACT_S.toFixed(1)} s`, observed: read.impact_t != null ? `${Number(read.impact_t).toFixed(1)} s` : 'unclear',
      pass: read.impact_t != null && Math.abs(read.impact_t - IMPACT_S) <= 1,
    },
  ];
  const passed = checks.filter((c) => c.pass).length;
  const hardFail = checks.some((c) => c.hard && !c.pass);
  const softFails = checks.filter((c) => !c.hard && !c.pass).length;
  return {
    checks,
    agreement: passed / checks.length,
    verdict: hardFail || softFails >= 2 ? 'reject' : 'pass',
    perception: { headContact: mainContact, maxLean, airbag: sawFrontBag, leftSeat, impactT: read.impact_t, neck },
    minor: viol.filter((x) => x.severity !== 'major').map((x) => `${x.what} (${x.t}s)`),
  };
}

// ---------------------------------------------------------------- fixer: physics-corrected caption
export async function fixCaption(caption, chk, exp) {
  const problems = chk.checks.filter((c) => !c.pass).map((c) => `- ${c.label}: expected ${c.expected}, video showed ${c.observed}`).join('\n');
  const msg = await claude.messages.create({
    model: VISION_MODEL,
    max_tokens: 6000,
    messages: [{
      role: 'user',
      content:
        `This is the structured caption (one line of JSON) that the PAN 2 world model used to render a ${SECONDS}-second crash video:\n${caption}\n\n` +
        `Our occupant physics simulation says: ${exp.text}\n\nThe rendered video broke physics:\n${problems}\n\n` +
        `Rewrite the caption so the video obeys the physics. Keep exactly the same seven top-level keys in the same order and the same format, ` +
        `keep subject IDs, keep events covering 0 to ${SECONDS} s with no gaps. State the physical facts explicitly in event_description and ` +
        `contained_actions (what fires and what stays stowed, how far the torso moves, what the head hits, that the dummy is one rigid body ` +
        `whose short neck only bends and never lengthens). Keep it concise: the whole caption must be under 3,800 characters ` +
        `(the model's hard limit is 1,536 tokens). Return only the JSON caption on one line.`,
    }],
  });
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const obj = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  let out = JSON.stringify(obj);
  if (out.length > 4200) {
    // trim the longest free-text fields until it fits the token limit
    const trim = (s, n) => (typeof s === 'string' && s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '.' : s);
    for (const k of ['video_style', 'lighting', 'perspective_view']) obj[k] = trim(obj[k], 160);
    for (const e of obj.events ?? []) e.event_description = trim(e.event_description, 260);
    out = JSON.stringify(obj);
  }
  return out;
}

// ---------------------------------------------------------------- one version: imagine -> read -> check (-> fix -> re-check)
async function version(st, v, frameId, exp) {
  const dir = path.join(OUT, st.id, `v${v.i}`);
  const save = () => persist(st);
  try {
    v.status = 'imagining'; save();
    const g = await generate({ prompt: v.prompt, seconds: SECONDS, seed: v.seed, startingFrame: frameId }, dir, () => {});
    v.video = `/pan2/${st.id}/v${v.i}/output.mp4`; v.genSeconds = g.seconds; v.caption = g.clip?.caption;
    v.status = 'checking'; save();
    const plan = `${v.prompt} ${exp.text}`;
    const read = await readVideo(await extractFrames(path.join(dir, 'output.mp4'), path.join(dir, 'frames')), plan);
    v.read = read; v.check = check(read, exp); v.status = v.check.verdict === 'pass' ? 'pass' : 'rejected'; save();
    // fixer: up to st.fixRounds physics-corrected re-renders; each round starts from the last caption and its failures
    let caption = v.caption, last = v.check;
    v.fixes = [];
    for (let round = 1; last.verdict !== 'pass' && st.fix && caption && round <= (st.fixRounds ?? 2); round++) {
      v.status = 'fixing'; v.fixRound = round; save();
      const fixed = await fixCaption(caption, last, exp);
      const sub = round === 1 ? 'fixed' : `fixed${round}`;
      const fdir = path.join(dir, sub);
      const g2 = await generate({ prompt: fixed, mode: 'raw', seconds: SECONDS, seed: v.seed, startingFrame: frameId }, fdir, () => {});
      const read2 = await readVideo(await extractFrames(path.join(fdir, 'output.mp4'), path.join(fdir, 'frames')), plan);
      const f = { round, caption: fixed, video: `/pan2/${st.id}/v${v.i}/${sub}/output.mp4`, read: read2, check: check(read2, exp), genSeconds: g2.seconds };
      v.fixes.push(f); v.fix = f; caption = fixed; last = f.check; save();
    }
    if (v.fix) v.status = v.fix.check.verdict === 'pass' ? 'fixed' : 'rejected';
  } catch (e) {
    v.status = 'error'; v.error = String(e.message).slice(0, 300);
  }
  save();
}

function finalCheck(v) { return v.fix?.check ?? v.check; }

function summarize(st) {
  const vs = st.versions;
  const usable = vs.filter((v) => v.status === 'pass' || v.status === 'fixed');
  const before = vs.filter((v) => v.check).map((v) => v.check.agreement);
  const after = vs.filter((v) => v.check).map((v) => finalCheck(v).agreement);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const heads = usable.map((v) => finalCheck(v).perception.headContact);
  const counts = {};
  for (const h of heads) counts[h] = (counts[h] ?? 0) + 1;
  const best = usable.slice().sort((a, b) => finalCheck(b).agreement - finalCheck(a).agreement)[0];
  st.summary = {
    imagined: vs.length,
    passedFirstTry: vs.filter((v) => v.status === 'pass').length,
    fixed: vs.filter((v) => v.status === 'fixed').length,
    rejected: vs.filter((v) => v.status === 'rejected').length,
    errors: vs.filter((v) => v.status === 'error').length,
    agreementBefore: avg(before),
    agreementAfter: avg(after),
    headContactVotes: counts,
    bestVideo: best ? (best.status === 'fixed' ? best.fix.video : best.video) : null,
    bestVersion: best?.i ?? null,
  };
}

async function persist(st) {
  await mkdir(path.join(OUT, st.id), { recursive: true });
  await writeFile(path.join(OUT, st.id, 'run.json'), JSON.stringify(st, null, 1));
}

export async function startRun({ input = {}, preset = 'tesla', imageDataUrl, n = 4, fix = true }) {
  const id = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '-' + crypto.randomBytes(2).toString('hex');
  const exp = expectation(input);
  const p = PRESETS[preset] ?? PRESETS.tesla;
  let frameFile = p.file;
  await mkdir(path.join(OUT, id), { recursive: true });
  if (imageDataUrl) {
    frameFile = path.join(OUT, id, 'input.jpg');
    const raw = path.join(OUT, id, 'upload.bin');
    await writeFile(raw, Buffer.from(imageDataUrl.split(',')[1], 'base64'));
    await run('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-frames:v', '1', '-filter_complex',
      '[0]scale=1248:704:force_original_aspect_ratio=increase,crop=1248:704,boxblur=30:5[bg];[0]scale=-2:704[fg];[bg][fg]overlay=(W-w)/2:0', frameFile]);
  } else {
    fs.copyFileSync(frameFile, path.join(OUT, id, 'input.jpg'));
  }
  const input2 = exp.sim.input;
  const st = {
    id, createdAt: new Date().toISOString(), input: input2, car: imageDataUrl ? 'car' : p.car, fix, fixRounds: 2,
    photo: `/pan2/${id}/input.jpg`, physics: { text: exp.text, lean: LEAN[exp.lean], torsoCm: exp.torsoCm, headContact: exp.headContact, risk: exp.sim.risk, metrics: exp.sim.metrics },
    versions: Array.from({ length: Math.max(1, Math.min(6, n)) }, (_, i) => ({ i, seed: 1000 + i * 137, prompt: crashPrompt(input2, imageDataUrl ? 'car' : p.car), status: 'queued' })),
    status: 'running',
  };
  runs.set(id, st);
  await persist(st);
  (async () => {
    try {
      const frameId = await uploadImage(frameFile);
      await Promise.all(st.versions.map((v) => version(st, v, frameId, exp)));
      summarize(st);
      st.status = 'done';
    } catch (e) {
      st.status = 'error'; st.error = String(e.message).slice(0, 300);
    }
    st.finishedAt = new Date().toISOString();
    await persist(st);
  })();
  return st;
}

export function getRun(id) {
  if (runs.has(id)) return runs.get(id);
  const f = path.join(OUT, id, 'run.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
}

export function listRuns() {
  if (!fs.existsSync(OUT)) return [];
  return fs.readdirSync(OUT).filter((d) => fs.existsSync(path.join(OUT, d, 'run.json'))).sort().reverse()
    .map((d) => { const r = JSON.parse(fs.readFileSync(path.join(OUT, d, 'run.json'), 'utf8')); return { id: r.id, status: r.status, input: r.input, summary: r.summary }; });
}
