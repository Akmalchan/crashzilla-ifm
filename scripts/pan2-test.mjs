// Smoke test: can FastPAN2 render a frontal crash from our pre-crash cabin frame?
// Run: node scripts/pan2-test.mjs   (needs REACTOR_API_KEY in .env)
import 'dotenv/config';
import { uploadImage, generate } from '../lib/pan2.js';

const FRAME = 'pan2/frames/cabin_pre_169.jpg';
const VARIANTS = [
  {
    name: 'belted_airbag',
    prompt:
      'Inside a car during a frontal crash test at 56 km/h, filmed from the rear passenger seat. ' +
      'A red crash-test dummy wearing a seatbelt sits in the driver seat holding the steering wheel. ' +
      'At 1 second the car hits a concrete wall: the dummy lurches forward, the seatbelt locks across its chest, ' +
      'the steering-wheel airbag inflates and the head sinks into the airbag, then the body rebounds back into the seat. ' +
      'Static camera mounted to the car.',
  },
  {
    name: 'unbelted_no_airbag',
    prompt:
      'Inside a car during a frontal crash test at 56 km/h, filmed from the rear passenger seat. ' +
      'A red crash-test dummy with no seatbelt sits in the driver seat holding the steering wheel. ' +
      'At 1 second the car hits a concrete wall: no airbag deploys, the dummy is thrown forward, ' +
      'its chest hits the steering wheel and its head strikes the windshield, then it slumps sideways. ' +
      'Static camera mounted to the car.',
  },
];

const fileId = await uploadImage(FRAME);
console.log('uploaded frame', fileId);
const results = await Promise.all(
  VARIANTS.map((v) =>
    generate({ prompt: v.prompt, seconds: 5, seed: 42, startingFrame: fileId }, `pan2/out/${v.name}`, (m) =>
      console.log(`[${v.name}]${m}`),
    ).then((r) => ({ ...v, ...r })),
  ),
);
for (const r of results) {
  console.log(`\n${r.name}: ${r.seconds.toFixed(1)} s, rewrite=${r.clip?.rewrite_status}`);
  console.log(`  caption: ${String(r.clip?.caption).slice(0, 400)}...`);
  console.log(`  video: ${r.folder}/output.mp4`);
}
