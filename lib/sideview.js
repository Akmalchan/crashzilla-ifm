// Side view the cabin camera can't see: start from the REAL camera frame, PAN 2 moves the camera to the
// driver's side and plays the crash following our 3D simulation's timeline (what hits what, how far).
import path from 'node:path';
import fs from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { uploadImage, generate } from './pan2.js';
import { simulate3d } from '../public/body3d.js';
const run = promisify(execFile);
const jobs = new Map();

export function sidePlan(input) {
  const sim = simulate3d(input);
  const m = sim.metrics, c = sim.contacts;
  const bits = [];
  bits.push(input.belted ? 'the seatbelt locks and holds the pelvis in the seat' : 'there is no seatbelt, the whole body slides forward off the seat');
  bits.push(`the torso pitches forward about ${m.maxTorsoTravelCm.toFixed(0)} cm`);
  if (c.headBag != null) bits.push('the steering-wheel airbag inflates in front of the chest and the head sinks into it');
  else if (!input.airbag) bits.push('NO airbag inflates');
  if (c.wheel != null) bits.push('the chest strikes the steering wheel rim');
  if (c.headWheel != null) bits.push('the head strikes the steering wheel');
  bits.push(`the neck bends forward at most ${Math.round(m.maxNeckBendDeg)} degrees and never stretches`);
  bits.push('then the body rebounds back into the seat');
  bits.push('no side curtain airbag deploys');
  return { sim, text: bits.join(', ') + '.' };
}

export async function startSideView({ imageDataUrl, input = {}, car = 'car', seed = 33 }) {
  const id = 'side-' + Date.now().toString(36);
  const dir = path.join('public', 'pan2side', id);
  fs.mkdirSync(dir, { recursive: true });
  const st = { id, status: 'preparing', input };
  jobs.set(id, st);
  (async () => {
    try {
      const raw = Buffer.from(imageDataUrl.split(',')[1], 'base64');
      await writeFile(path.join(dir, 'in.jpg'), raw);
      // PAN 2 wants 16:9 → centre crop (no blurred padding: it confuses the model)
      await run('ffmpeg', ['-v', 'error', '-y', '-i', path.join(dir, 'in.jpg'), '-vf', 'scale=1248:704:force_original_aspect_ratio=increase,crop=1248:704', path.join(dir, 'start.jpg')]);
      const frameId = await uploadImage(path.join(dir, 'start.jpg'));
      const plan = sidePlan(input);
      st.plan = plan.text;
      const caption = {
        video_style: 'Realistic high-speed crash-test footage in slow motion, one continuous shot, no cuts.',
        lighting: 'Same lighting as the first frame.',
        perspective_view: 'Starts at the first frame (camera behind the driver seat), then the camera tracks left and pans right to view the driver crash-test dummy from its left side, level with its head.',
        subjects_lifecycle: [{ subject_id: '<|Subject1|>', display_name: 'crash dummy', subject_attribute: `crash-test dummy driver, short rigid neck${input.belted ? ', seatbelt across chest and lap' : ', no seatbelt'}` }],
        init_frame_visual_description: `View from behind the driver seat of a ${car}. A crash-test dummy sits in the driver seat holding the steering wheel.`,
        events: [
          { event_index: 0, time_range_sec: '0 to 3', event_description: 'Before impact the camera moves sideways to the left and turns right so the dummy is seen from its left side: face, chest, steering wheel and dashboard visible from the side.', camera_motion: [{ time_range_sec: '0 to 3', camera_motion: ['track left', 'pan right'] }], contained_actions: [{ time_range_sec: '0 to 3', action: '<|Subject1|> sits upright holding the steering wheel' }] },
          { event_index: 1, time_range_sec: '3 to 8', event_description: `Seen from the side, the car hits a wall at 3 seconds at ${input.speedKmh ?? 56} km/h: ${plan.text}`, camera_motion: [{ time_range_sec: '3 to 8', camera_motion: ['static'] }], contained_actions: [{ time_range_sec: '3 to 4', action: `<|Subject1|> is thrown forward: ${plan.text.split(', then')[0]}` }, { time_range_sec: '4 to 8', action: '<|Subject1|> rebounds back into the seat' }] },
        ],
      };
      st.status = 'pan2 rendering';
      await generate({ prompt: caption, seconds: 8, seed, startingFrame: frameId, mode: 'raw' }, dir, () => {});
      st.video = `/pan2side/${id}/output.mp4`;
      st.status = 'done';
    } catch (e) { st.status = 'error'; st.error = String(e.message).slice(0, 300); }
  })();
  return st;
}
export const getSideView = (id) => jobs.get(id);
