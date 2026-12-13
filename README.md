# Crashzilla × PAN 2 — the physics referee for world models

> **Every car has a camera. No camera sees the whole crash.**
> Crashzilla turns the real cabin camera into a full 3D reconstruction of what happened to the human body, uses **PAN 2** to render the views the camera physically cannot capture, and is the first system that **grades a world model against crash physics** before anyone trusts it.

Built at the **IFM PAN 2 World Model Build Day** · San Francisco · Dec 13 2026 · Track: 🤖 **Application**

### 🔴 Live: **[crashzilla-pan2.vercel.app](https://crashzilla-pan2.vercel.app)** · [Dashboard](https://crashzilla-pan2.vercel.app/app) · [Ambulance + ER alert](https://crashzilla-pan2.vercel.app/er) · [Trailer](https://crashzilla-pan2.vercel.app/media/trailer.mp4)

**Help arrives ready.** Today paramedics find out what happened only when they reach the scene. With Crashzilla, the second the car's camera sees a crash, the **ambulance crew and the nearest ER** get an alert on their phones: likely injuries per organ, the gear to bring to the scene (chest decompression kit, O-neg blood, C-collar, traction splint, pelvic binder) and what the ER should have ready (trauma team, CT, FAST, blood bank). The gear list isn't hard-coded: every item comes from the injuries our physics predicts.

`📷 car cabin camera  →  ⚡ Crashzilla (Drex Max + 3D crash physics + PAN 2)  →  🚑 ambulance + 🏥 ER`

![PAN 2 side view generated from the real cabin-camera frame](pan2/shots/side-view.jpg)

## At a glance

| | |
|---|---|
| PAN 2 / FastPAN2 clips generated today | **45+** via Reactor (`reactor/fast-pan2`) |
| PAN 2 features in the product | **3**: side view, PAN 2 Lab, physics-fix loop |
| PAN 2 crash clips caught breaking physics | **12 of 14 (86%)**: stretched necks, phantom side airbags, seatbelts appearing from nowhere, the car changing model |
| Neck stretch after one physics-fix round | **1.9× → 1.4×** |
| Camera killed 25% into the crash: 3D physics finishes it | **89% match**, 4.6 cm average head error (Prius) |
| Camera killed 40% in | **92% match**, 3.1 cm (Prius) |
| 3D occupant simulation, full 200 ms crash | **~30 ms** in the browser |
| Injury criteria | HIC₁₅, chest deflection, Nij, femur load → official **NHTSA NCAP** risk curves |
| Ambulance + ER alert | **< 1 s** from crash to the crew's phone: injuries, gear to bring, ER prep |
| Camera reader | Drex Max: **0.41 s vs 5.5 s** for a frontier LLM, ~466× cheaper (12 live crashes) |

## The big picture: every car, every crash, every world model

**Crashzilla is built to run on every car on the road and to make every world model physically trustworthy.**

### Scale

| | |
|---|---|
| Cars that already carry a cabin camera | EU **GSR2** makes driver-monitoring mandatory on every new car (drowsiness since 2024, advanced distraction 2026). **Hundreds of millions** of cabin cameras are coming online, and Crashzilla turns each one into a trauma sensor. |
| Crashes per year | **~6 M** police-reported crashes in the US alone, **~1.2 M** road deaths worldwide (WHO). Every one of them is a Crashzilla event. |
| Runs on the edge | The 3D occupant physics runs a full crash in **~30 ms in a browser tab**: it fits on an in-car chip, with no cloud round-trip in the golden hour. |
| Cost per crash | Drex camera read ≈ **$0.0003**, physics free (local), ambulance + ER alert in **under a second**. It scales to millions of crashes for the price of a coffee per thousand. |
| Zero integration for the car | Input is the video the camera already records, and output is a standard **eCall** packet (mandatory in every new EU car since 2018) plus an injury pre-alert. Plug-in, not rip-and-replace. |
| Stateless, horizontally scalable | Node workers + a Reactor generation queue with back-off and jitter. Add workers, add throughput. |

### The data flywheel: Crashzilla makes PAN 2 better

Every PAN 2 clip our referee rejects comes with **what broke, by how much, and the fixed caption that passes**. That is a **physics preference dataset**: (bad clip, good clip, reason) triples, generated automatically, forever.

```
PAN 2 generates ──► Crashzilla referee grades ──► fix loop repairs
        ▲                                               │
        └──────── physics reward / preference data ◄────┘
```

- **For IFM:** a ready-made **physics reward signal** to post-train PAN 2 and the next PAN on crash dynamics (necks that don't stretch, belts that don't teleport, airbags that obey timing).
- **For the field:** **CrashBench**, an open benchmark that scores *any* video world model (PAN, Genie, Cosmos…) on physical plausibility in the highest-stakes scenario there is.

### Who pays

| Customer | What they get |
|---|---|
| **Automakers / DMS vendors** | Crash-to-injury software for the camera they already ship; NCAP and regulatory upside. |
| **Insurers** | Instant first-notice-of-loss with injury severity: faster, more accurate claims and reserving. |
| **EMS & trauma centers** | An organ-level pre-alert before the ambulance arrives: the right team, the right scan, the right blood. |
| **Fleets** (trucking, ride-hail, robotaxi) | Every incident reconstructed, scored and documented automatically. |
| **World-model labs** | The physics referee, CrashBench and preference data to train on. |

### Roadmap

| When | Milestone |
|---|---|
| **Now** | Real camera → 3D physics → injury odds → ER card · PAN 2 side view · PAN 2 Lab · physics referee · camera-cut recovery |
| **Next 30 days** | CrashBench v1 public: physics scores for every major video world model. Referee API for world-model teams. |
| **Next 90 days** | Physics-preference dataset from 10,000+ refereed PAN 2 clips, offered to IFM for post-training. eCall-compatible crash packet. |
| **6 months** | Pilots with an EMS agency and a fleet operator; in-car edge build of the physics core. |
| **12 months** | OEM / DMS-vendor integration: every new car with a cabin camera ships with a trauma pre-alert. |

## Use of PAN 2 / FastPAN2

PAN 2 is not a decoration here. It is the only way to get footage that doesn't exist.

| Feature | What PAN 2 does | Why only a world model can do it | Code |
|---|---|---|---|
| **1 · Side view the camera can't see** | Starts from the *real* cabin-camera frame, flies the camera to the driver's side, plays the crash. | The cabin camera is behind the seat; the face, chest and airbag contact are hidden. | `lib/sideview.js`, `POST /api/pan2/side` |
| **2 · PAN 2 Lab: crashes with known answers** | Generates crash clips from real cabin frames for chosen settings (belt / no belt, airbag / none, 40–72 km/h). Every clip ships with its ground-truth label. | Real crash-test footage is rare and unlabeled. PAN 2 makes a labeled test set on demand. | `lib/factory.js`, `scripts/factory-run.mjs` |
| **3 · Physics-fix loop** | When a clip breaks physics, we rewrite PAN 2's **own caption** (raw mode) and re-render with the same seed. | It uses PAN 2's structured caption format (events, subjects, camera motion) as a control surface. | `lib/reconstruct.js` (`fixCaption`), `lib/pan2.js` |

**Physics drives PAN 2, not the other way round.** For the side view, our 3D simulation writes the script PAN 2 must follow: belt locks at the pelvis, torso travels *N* cm, head sinks into the airbag, neck bends at most *N*°, rebound, no side curtain. The prompt is generated from the simulation output (`sidePlan()` in `lib/sideview.js`).

## Technical execution

```
real cabin video ──► head tracking (template matching, scripts/track2.mjs)
                 │
                 ├─► 3D occupant physics (public/body3d.js)
                 │     jointed pelvis–spine–chest–neck–head chain, 20 µs steps
                 │     lap + shoulder belt with load limiter, frontal airbag, wheel,
                 │     door, side curtain, seat back, headrest · any crash direction
                 │
                 ├─► camera fit (public/fit.js): similarity transform + grid search
                 │     over crash pulse, belt slack, time scale
                 │
                 ├─► PAN 2 (lib/pan2.js): side view · labeled crash clips · fix loop
                 │
                 ├─► physics referee (lib/reconstruct.js): per-frame vision read →
                 │     anatomy / scene / belt / airbag / curtain / neck-length checks
                 │
                 └─► Drex Max (lib/drex.js): crash phase, airbag, belt, head contact,
                       lean → organ injury odds → ER pre-alert
```

- **Validated:** NCAP 56 km/h belted + airbag → HIC 255, chest 29 mm, Nij 0.24, within ~12% of our 1D NCAP-calibrated model. Unbelted, no-airbag, side impact (90°), far side (−90°) and rear impact all run.
- **Real-world plumbing:** Reactor upload → presigned PUT → generate → poll → download, with 429 back-off (`retry_after_seconds` + jitter) and a caption length guard under PAN 2's 1536-token limit.

## Creativity & innovation

- **World model as a sensor.** PAN 2 isn't used to make a video for its own sake. It fills the blind spots of a real sensor, constrained by physics.
- **World model as a test-data factory.** Every generated crash has a known answer, so the camera AI can be graded on footage that was never filmed.
- **World model under audit.** As far as we know, this is the first crash-physics referee for a video world model: it says what PAN 2 got wrong, by how much, and fixes it.

## Usefulness & impact

- ~1.2 M people die on roads every year (WHO). In the "golden hour" after a crash, the ER doesn't know what happened inside the car.
- Cars already have cabin cameras (driver monitoring is becoming standard in new cars). Crashzilla turns that camera into an injury pre-alert: organ-level risk, trauma-team activation, CT head, C-spine, FAST, blood bank.
- **Camera dies mid-crash?** That's common: impact, power loss, airbag dust. The 3D physics fitted to the frames before the cut finishes the crash (89–92% match from 25–40% of the footage).

## Presentation: try it

1. **TESLA / PRIUS** → **◉ WATCH THE DRIVER**: Drex reads every frame, the 3D body replays the crash, the ER card fills in.
2. **✂ CAMERA CUT 25% / 50%** → "SIGNAL LOST", the physics finishes the crash → **REVEAL** real (green) vs predicted (red).
3. **SIDE VIEW · PAN 2** → PAN 2 shows the side of the crash the camera can't see, scripted by our physics.
4. **PAN 2 Lab** (`node scripts/factory-run.mjs`): generates labeled crashes, gives a physics verdict per clip, fixes what fails, grades Drex on the survivors. Results land in `public/factory/<run>/factory.json`.

```bash
npm install
cp .env.example .env   # REACTOR_API_KEY, NACE_API_KEY, ANTHROPIC_API_KEY
node server.js         # http://localhost:4310/app
```

| Code | What |
|---|---|
| `lib/pan2.js` | Reactor FastPAN2 client: upload, generate, poll, download, 429 retry |
| `lib/sideview.js` | Side view generated from the real frame, scripted by the 3D physics |
| `lib/factory.js` | PAN 2 Lab: generate → physics check → fix → Drex read → grade |
| `lib/reconstruct.js` | Physics referee + caption fixer |
| `lib/drex.js` | Drex Max frame reader + summarizer |
| `public/body3d.js` | 3D occupant crash physics + injury criteria |
| `public/fit.js` | Fits the 3D physics to the real camera track |
| `scripts/track2.mjs` | Head tracker for real crash video |

Crash videos: NHTSA public crash-test footage. Crash-test dummies only.

---

# Base project: Crashzilla (Drexathon, Nov 2026)


Crashzilla watches the driver camera during a crash, rebuilds what happened to the body, and tells the ER which organs are likely hurt — before the ambulance arrives.

Built at the **Drexathon** (Nace AI × Adobe EDU, Nov 14 2026) · Track: **Apex Predator — Drex vs. the Giants**.

![dashboard](docs/dashboard.png)

## How it works

| Step | What happens | Who does it |
|---|---|---|
| **1 · Watch** | 36 frames from the in-cabin camera. Every frame: crash phase, airbag, how far the body is thrown, what the head hits, how violent the motion is (216 decisions per video). | **Drex Max** (`drex-max-v1.1`, images) |
| **2 · Measure** | Occupant physics: half-sine crash pulse, belt + load limiter, airbag, head on a neck, knees to the dash. Outputs the same numbers a crash-test dummy records: **HIC₁₅, chest deflection, Nij, femur load**. | Our code (`public/physics.js`) |
| **3 · Score** | The official **NHTSA NCAP injury-risk curves** turn those numbers into probabilities (head, chest, neck, knee-thigh-hip). | Our code |
| **4 · Predict** | Odds for **14 organs/regions** (brain, cervical spine, ribs, lungs, heart/aorta, liver, spleen, kidneys, bowel, pelvis, femur, lower leg, arms, skull) + ER calls: destination, trauma team, CT head, C-spine, FAST, blood bank. | **Drex Max** |
| **5 · Alert** | ER pre-alert card, 3D x-ray replay synced to the video. | UI |

## Drex vs a frontier LLM (Track 1)

Same crash, same state text, same 19 questions, measured live in the app:

| | Drex Max | Claude Opus 5.5 |
|---|---|---|
| Time | **~0.3–0.4 s** | ~6.5 s |
| Cost | **~$0.00002** | ~$0.02 |
| Output | calibrated probability per option | one guess per question |

Mass-casualty mode triages 100 crash variants in parallel with Drex.

## Accuracy check

On the NHTSA 56 km/h Tesla Model 3 test, Drex Max estimated ΔV **≈ 52 km/h from the driver camera alone** (true: 56 km/h). The belted 56 km/h case scores a 12 % chance of any serious injury; NHTSA 5-star frontal means the same curves give under 10 % — close, slightly conservative, because our occupant model is simplified.

**Honest limits:** simplified lumped-mass occupant model (not finite-element); organ-level odds are Drex's judgment from the crash measurements and are not validated against hospital outcomes; decision support only, not a diagnosis.

## Run it

```bash
npm install
cp .env.example .env   # add NACE_API_KEY (and ANTHROPIC_API_KEY for the LLM race)
npm start              # http://localhost:4310  (landing)  ·  /app (dashboard)
```

## Credits

- Crash footage: NHTSA NCAP test of a 2018 Tesla Model 3 (U.S. government work, public domain).
- Human model: `Xbot.glb` from the three.js examples (MIT).
- Built with three.js, Express, Drex Max (Nace AI), Claude Opus 5.5 as the baseline.
