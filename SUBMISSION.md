# Form answers (copy-paste)

**Project name:** Crashzilla × PAN 2

**One-line description:** The car's cabin camera sees the crash, Crashzilla rebuilds what happened to the body in 3D, and the ambulance and ER get an alert with likely injuries and the gear to bring, so help arrives ready.

**Track:** 🤖 Application

**Project description:**
Every new car has a cabin camera, but no camera sees the whole crash: the face, chest and airbag contact are hidden behind the seat, and the camera often dies on impact. Crashzilla turns that real footage into a 3D reconstruction of what happened to the occupant's body (jointed spine/neck/head physics, belt, airbag, door; HIC, chest deflection, Nij, femur load scored on NHTSA NCAP curves) and alerts the ambulance crew and the nearest ER within seconds: likely injuries per organ, the gear to bring to the scene (chest decompression kit, O-neg blood, C-collar, traction splint), and what the ER should have ready (trauma team, CT, blood bank). Help arrives ready instead of finding out at the scene.

How it uses PAN 2 (FastPAN2 via Reactor, 45+ clips today):
1. Side view the camera can't see: PAN 2 starts from the real cabin frame and flies the camera to the driver's side. Our physics simulation writes the script it must follow (torso travel, head into the airbag, neck bend).
2. PAN 2 Lab: PAN 2 generates crash clips with known settings (belt / no belt, airbag / none, speed), so every clip has a ground-truth label, which makes a test set for the camera AI on crashes never filmed.
3. Physics referee + fix loop: a vision checker grades every PAN 2 clip against crash physics. It caught 12 of 14 clips breaking physics (stretched necks, phantom side airbags, belts appearing, the car changing model), then rewrote PAN 2's own caption and re-rendered (neck 1.9× → 1.4×).

Plus: if the camera dies mid-crash, the physics fitted to the frames it did see finishes the crash with an 89–92% match to the hidden real footage.

Scale and vision: hundreds of millions of cabin cameras are coming online (EU GSR2 mandates driver monitoring on every new car), and the 3D physics runs a full crash in ~30 ms, small enough for an in-car chip. Every PAN 2 clip our referee rejects plus its fix is a physics preference pair, so Crashzilla doubles as a data flywheel and reward signal to post-train PAN 2 on real-world physics. Next up is CrashBench, an open physics benchmark for every video world model.

Who it's for: ambulance crews, dispatch and ER trauma teams (golden-hour triage), automakers and fleet/driver-monitoring vendors, and world-model teams who need a physics referee before their videos are trusted in safety settings.
