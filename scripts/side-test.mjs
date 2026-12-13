// Test: can PAN 2 swing from the real rear cabin frame to a side view of the same crash?
import 'dotenv/config';
import { uploadImage, generate } from '../lib/pan2.js';
import { simulate3d } from '../public/body3d.js';
const sim = simulate3d({ speedKmh: 56, belted: true, airbag: true });
const m = sim.metrics;
const facts = `Physics of this crash (must be followed): 56 km/h frontal impact into a rigid wall. Seatbelt locks and holds the pelvis in the seat. The torso pitches forward about ${m.maxTorsoTravelCm.toFixed(0)} cm, the steering-wheel airbag inflates in front of the chest, and the head sinks into the airbag about ${Math.round(sim.contacts.headBag)} ms after impact. The neck bends forward at most ${m.maxNeckBendDeg.toFixed(0)} degrees and never stretches. Then the body rebounds back into the seat. No side curtain airbag. The dummy is one solid rigid body.`;
const frame = await uploadImage('pan2/frames/cabin_pre_169.jpg');
const prompts = {
  rewrite_side: `High-speed crash-test footage in slow motion. The camera starts behind the driver seat looking at the crash-test dummy driver, then in the first two seconds smoothly glides around to the driver's left side and stops level with the dummy's head, looking straight at the dummy's side profile through the open driver window area, so the face, chest, steering wheel and airbag are clearly visible from the side. Then the car hits the wall. ${facts}`,
};
const jobs = [];
for (const [name, prompt] of Object.entries(prompts)) for (const seed of [11, 22]) {
  jobs.push(generate({ prompt, seconds: 8, seed, startingFrame: frame, mode: 'rewrite' }, `pan2/side/${name}_${seed}`, () => {}).then((g) => console.log(name, seed, 'ok', g.seconds + 's')).catch((e) => console.log(name, seed, 'ERR', e.message.slice(0, 200))));
}
await Promise.all(jobs);
