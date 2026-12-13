import 'dotenv/config';
import { uploadImage, generate } from '../lib/pan2.js';
import { simulate3d } from '../public/body3d.js';
const sim = simulate3d({ speedKmh: 56, belted: true, airbag: true }); const m = sim.metrics;
const physics = `seatbelt locks and holds the pelvis in the seat, the torso pitches forward about ${m.maxTorsoTravelCm.toFixed(0)} cm, the steering-wheel airbag inflates in front of the chest and the head sinks into it, the neck bends forward and never stretches, then the body rebounds into the seat. No side curtain airbag deploys.`;
const frame = await uploadImage('pan2/frames/cabin_crop_169.jpg');
const raw = {
  video_style: 'Realistic high-speed crash-test footage in slow motion, one continuous shot, no cuts.',
  lighting: 'Bright overcast daylight through the windshield and side windows.',
  perspective_view: 'Starts behind the driver seat looking forward at the dummy, then the camera tracks left and pans right to view the driver dummy from its left side, level with its head.',
  subjects_lifecycle: [{ subject_id: '<|Subject1|>', display_name: 'crash dummy', subject_attribute: 'red-bodied crash-test dummy with yellow and black circular head marking, short rigid neck, black seatbelt across chest and lap' }],
  init_frame_visual_description: 'View from behind and above the black leather driver seat of a Tesla Model 3. A red crash-test dummy with a yellow and black head marking sits in the driver seat holding the steering wheel. The dashboard screen and windshield are ahead.',
  events: [
    { event_index: 0, time_range_sec: '0 to 3', event_description: 'Before impact the camera moves sideways to the left and turns right so the dummy is seen from its left side in profile: face, chest, steering wheel and dashboard visible from the side.', camera_motion: [{ time_range_sec: '0 to 3', camera_motion: ['track left', 'pan right'] }], contained_actions: [{ time_range_sec: '0 to 3', action: '<|Subject1|> sits upright holding the steering wheel' }] },
    { event_index: 1, time_range_sec: '3 to 8', event_description: `Seen from the side, the car hits a wall at 3 seconds: ${physics}`, camera_motion: [{ time_range_sec: '3 to 8', camera_motion: ['static'] }], contained_actions: [{ time_range_sec: '3 to 4', action: '<|Subject1|> is thrown forward, the airbag inflates and the head sinks into it while the belt holds the chest' }, { time_range_sec: '4 to 8', action: '<|Subject1|> rebounds back into the seat as the airbag deflates' }] },
  ],
};
await Promise.all([
  generate({ prompt: raw, seconds: 8, seed: 33, startingFrame: frame, mode: 'raw' }, 'pan2/side/raw_track_33', () => {}).then(() => console.log('raw ok')).catch((e) => console.log('raw ERR', e.message.slice(0, 300))),
  generate({ prompt: `Side view, slow-motion crash-test footage filmed from outside the open driver window of a Tesla Model 3, camera level with the head of a red crash-test dummy driver with a yellow and black head marking, seen in profile. At 1 second the car hits a wall: ${physics} Static camera fixed to the car, no cuts.`, seconds: 6, seed: 44, startingFrame: null, mode: 'rewrite' }, 'pan2/side/text_side_44', () => {}).then(() => console.log('text ok')).catch((e) => console.log('text ERR', e.message.slice(0, 300))),
]);
