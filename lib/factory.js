// Crash clip factory: PAN 2 makes crashes we chose the settings for (so we KNOW the right answer),
// our physics check throws out the clips that break physics, and Drex reads the rest frame by frame.
// The result is a graded test set for Crashzilla's camera reader: how often Drex reads belt, airbag,
// head contact and lean correctly.
import path from 'node:path';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import { uploadImage, generate } from './pan2.js';
import { PRESETS, expectation, crashPrompt, extractFrames, readVideo, check, fixCaption } from './reconstruct.js';
import { readFrame, summarizeFrames } from './drex.js';

export const DEFAULT_CASES = [
  { speedKmh: 48, belted: true, airbag: true },
  { speedKmh: 64, belted: true, airbag: true },
  { speedKmh: 56, belted: true, airbag: true },
  { speedKmh: 56, belted: false, airbag: true },
  { speedKmh: 56, belted: true, airbag: false },
  { speedKmh: 56, belted: false, airbag: false },
  { speedKmh: 40, belted: true, airbag: true },
  { speedKmh: 72, belted: false, airbag: true },
];

const LEAN = ['none', 'slight', 'moderate', 'far', 'extreme'];

export async function runFactory({ cases = DEFAULT_CASES, presets = ['tesla', 'prius', 'mercedes'], framesPerClip = 12, log = () => {} } = {}) {
  const id = new Date().toISOString().replace(/[:.T]/g, '-').slice(0, 19);
  const root = path.join('public', 'factory', id);
  fs.mkdirSync(root, { recursive: true });
  const st = { id, createdAt: new Date().toISOString(), status: 'running', clips: [] };
  const save = () => fs.writeFileSync(path.join(root, 'factory.json'), JSON.stringify(st, null, 1));
  const frameIds = {};
  for (const p of new Set(cases.map((_, i) => presets[i % presets.length]))) frameIds[p] = await uploadImage(PRESETS[p].file);
  st.clips = cases.map((input, i) => ({ i, input: { age: 35, ...input }, preset: presets[i % presets.length], seed: 500 + i * 71, status: 'queued' }));
  save();

  await Promise.all(st.clips.map(async (c) => {
    const dir = path.join(root, `c${c.i}`);
    try {
      const exp = expectation(c.input);
      c.truth = { belt: c.input.belted, airbag: c.input.airbag, headContact: exp.headContact, lean: exp.lean, torsoCm: +exp.torsoCm.toFixed(0) };
      c.status = 'imagining'; save();
      const prompt = crashPrompt(c.input, PRESETS[c.preset].car);
      await generate({ prompt, seconds: 5, seed: c.seed, startingFrame: frameIds[c.preset] }, dir, () => {});
      c.video = `/factory/${id}/c${c.i}/output.mp4`;
      c.status = 'physics check'; save();
      const read = await readVideo(await extractFrames(path.join(dir, 'output.mp4'), path.join(dir, 'frames')), `${prompt} ${exp.text}`);
      c.check = check(read, exp);
      let videoPath = path.join(dir, 'output.mp4');
      if (c.check.verdict !== 'pass') {
        // one physics-fix round: rewrite PAN 2's own caption so it obeys the physics, re-render with the same seed
        c.status = 'fixing'; save();
        const caption = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')).messages?.find((m) => m.type === 'clip_generated')?.data?.clip?.caption;
        if (caption) {
          const fixed = await fixCaption(caption, c.check, exp);
          const fdir = path.join(dir, 'fixed');
          await generate({ prompt: fixed, mode: 'raw', seconds: 5, seed: c.seed, startingFrame: frameIds[c.preset] }, fdir, () => {});
          const read2 = await readVideo(await extractFrames(path.join(fdir, 'output.mp4'), path.join(fdir, 'frames')), `${prompt} ${exp.text}`);
          c.fixCheck = check(read2, exp);
          if (c.fixCheck.verdict === 'pass') { c.fixed = true; c.video = `/factory/${id}/c${c.i}/fixed/output.mp4`; videoPath = path.join(fdir, 'output.mp4'); }
        }
        if (!c.fixed) { c.status = 'rejected'; save(); log(`c${c.i} rejected by physics`); return; }
      }
      c.status = 'drex reading'; save();
      const frames = await extractFrames(videoPath, path.join(dir, 'drex'), framesPerClip);
      const answers = [];
      for (const f of frames) {
        const img = 'data:image/jpeg;base64,' + (await readFile(f.file)).toString('base64');
        try { const r = await readFrame(img); answers.push({ t: f.t, a: r.answers }); } catch (e) { log(`drex frame err ${e.message}`); }
      }
      if (!answers.length) throw new Error('Drex read no frames');
      const d = summarizeFrames(answers);
      c.drex = d;
      c.score = {
        belt: d.belt === c.truth.belt,
        airbag: d.airbag === c.truth.airbag,
        head: d.headContact === c.truth.headContact,
        lean: Math.abs(d.lean - c.truth.lean) <= 1,
      };
      c.status = 'graded'; save(); log(`c${c.i} graded ${JSON.stringify(c.score)}`);
    } catch (e) { c.status = 'error'; c.error = String(e.message).slice(0, 300); save(); log(`c${c.i} error ${c.error}`); }
  }));

  const graded = st.clips.filter((c) => c.status === 'graded');
  const acc = (k) => (graded.length ? graded.filter((c) => c.score[k]).length / graded.length : null);
  st.summary = {
    made: st.clips.length,
    rejectedByPhysics: st.clips.filter((c) => c.status === 'rejected').length,
    passedFirstTry: st.clips.filter((c) => c.status === 'graded' && !c.fixed).length,
    fixedByPhysics: st.clips.filter((c) => c.status === 'graded' && c.fixed).length,
    errors: st.clips.filter((c) => c.status === 'error').length,
    testSet: graded.length,
    accuracy: { belt: acc('belt'), airbag: acc('airbag'), head: acc('head'), lean: acc('lean') },
    misses: graded.flatMap((c) => Object.entries(c.score).filter(([, ok]) => !ok).map(([k]) => ({ clip: c.i, field: k, truth: k === 'lean' ? LEAN[c.truth.lean] : c.truth[k === 'head' ? 'headContact' : k], drex: k === 'lean' ? LEAN[c.drex.lean] : c.drex[k === 'head' ? 'headContact' : k] }))),
  };
  st.status = 'done'; save();
  return st;
}
