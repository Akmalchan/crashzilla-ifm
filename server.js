import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { simulate, describe } from "./public/physics.js";
import { startRun, getRun, listRuns, expectation } from "./lib/reconstruct.js";
import { drex, FRAME_Q } from "./lib/drex.js";
import { startSideView, getSideView } from "./lib/sideview.js";

const app = express();
app.use(express.json({ limit: "20mb" }));
app.get("/app", (_req, res) => res.sendFile(path.resolve("public/app.html")));
// ER side: the dashboard pushes each pre-alert here, the ER pager (/er) picks it up
let erAlerts = [];
app.get("/er", (_req, res) => res.sendFile(path.resolve("public/er.html")));
app.post("/api/er/alert", (req, res) => { const a = { ...req.body, id: Date.now().toString(36), at: Date.now() }; erAlerts = [a, ...erAlerts].slice(0, 20); res.json({ id: a.id }); });
app.get("/api/er/alerts", (_req, res) => res.json(erAlerts));
app.use(express.static("public"));
app.use("/three", express.static("node_modules/three"));
app.use("/pan2-frames", express.static("pan2/frames"));

const CACHE = path.resolve("data/cache.json");
fs.mkdirSync("data", { recursive: true });
const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, "utf8")) : {};
const saveCache = () => fs.writeFileSync(CACHE, JSON.stringify(cache, null, 1));

// ---------- the questions Drex answers ----------
const AIS = ["none", "minor (AIS 1)", "moderate (AIS 2)", "serious (AIS 3)", "severe (AIS 4)", "critical (AIS 5)"];
export const ORGANS = {
  brain: "Brain: concussion, contusion or intracranial bleed",
  skull_face: "Skull and facial bones",
  cervical_spine: "Cervical spine and spinal cord (neck)",
  ribs: "Ribs and sternum fractures",
  lungs: "Lungs: contusion, pneumothorax, hemothorax",
  heart_aorta: "Heart and thoracic aorta (blunt cardiac injury, aortic tear)",
  liver: "Liver laceration",
  spleen: "Spleen laceration",
  kidneys: "Kidneys",
  bowel: "Bowel and mesentery (seat-belt sign injuries)",
  pelvis: "Pelvis fracture",
  femur: "Femur and hip (knee-thigh-hip complex)",
  lower_leg: "Tibia, fibula, ankle and foot",
  arms: "Arms, wrists, clavicle",
};

function decisionQuestions() {
  const q = {};
  for (const [id, desc] of Object.entries(ORGANS)) {
    q[id] = { type: "score", instructions: `Most likely worst injury severity for: ${desc}.`, criteria: AIS };
  }
  q.destination = {
    type: "choice",
    instructions: "Where should EMS take this patient?",
    criteria: {
      level1_trauma: "Level I trauma center: life- or limb-threatening injury likely",
      level2_trauma: "Level II trauma center: serious but stable injuries likely",
      community_er: "Nearest community emergency department",
      urgent_care: "Urgent care or release at scene",
    },
  };
  q.trauma_activation = { type: "noul", instructions: "Should the ER activate the full trauma team before arrival?" };
  q.ct_head = { type: "noul", instructions: "Is a head CT indicated on arrival?" };
  q.ct_cspine = { type: "noul", instructions: "Is cervical spine imaging indicated?" };
  q.fast_exam = { type: "noul", instructions: "Is a FAST ultrasound for internal abdominal bleeding indicated?" };
  q.blood_ready = { type: "noul", instructions: "Should the blood bank prepare units for transfusion?" };
  return q;
}

function perceptionQuestions() {
  return {
    crash_type: { type: "choice", instructions: "Image 1 and 2 show the outside of the vehicle at impact. What kind of crash is this?", criteria: { frontal_full: "Full-width frontal impact into a barrier or vehicle", frontal_offset: "Offset or oblique frontal impact", side: "Side impact", rear: "Rear impact", rollover: "Rollover" } },
    airbag_seen: { type: "noul", instructions: "Images 3 and 4 show the driver. Has a frontal airbag deployed in front of the driver?" },
    belt_seen: { type: "noul", instructions: "In images 3 and 4, is the driver wearing a shoulder seat belt?" },
    intrusion: { type: "score", instructions: "How much has the front of the car crushed or intruded toward the cabin?", criteria: ["none", "minor", "moderate", "severe"] },
    severity: { type: "score", instructions: "Overall, how violent does this crash look?", criteria: ["minor", "moderate", "serious", "severe", "catastrophic"] },
  };
}


// ---------- frontier LLM baseline (same questions, same state) ----------
const claude = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
const LLM_MODEL = process.env.LLM_MODEL || "claude-opus-5-5";
const PRICE = { "claude-opus-5-5": [5, 25], "claude-fable-5-2": [8, 40] }; // $ per 1M in/out (list)

async function llmBaseline(state, questions) {
  if (!claude) throw new Error("ANTHROPIC_API_KEY missing");
  const spec = Object.entries(questions).map(([id, q]) =>
    q.type === "score" ? `"${id}": integer 0-${q.criteria.length - 1} (${q.criteria.join(" | ")}) — ${q.instructions}`
      : q.type === "choice" ? `"${id}": one of ${Object.keys(q.criteria).join(", ")} — ${q.instructions}`
        : `"${id}": probability 0-1 — ${q.instructions}`).join("\n");
  const t0 = performance.now();
  const msg = await claude.messages.create({
    model: LLM_MODEL,
    max_tokens: 2000,
    system: "You are an emergency-medicine decision engine. Answer with ONE JSON object only, no prose.",
    messages: [{ role: "user", content: `${state}\n\nReturn JSON with these keys:\n${spec}` }],
  });
  const ms = performance.now() - t0;
  const text = msg.content.filter(b => b.type === "text").map(b => b.text).join("");
  const answers = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  const [pi, po] = PRICE[LLM_MODEL] ?? [5, 25];
  const cost = (msg.usage.input_tokens * pi + msg.usage.output_tokens * po) / 1e6;
  return { model: LLM_MODEL, answers, ms, usage: msg.usage, cost };
}

const drexCost = (usage) => ((usage?.input_tokens ?? 0) * 0.03) / 1e6;

// ---------- routes ----------
app.get("/api/status", (_req, res) => res.json({ nace: Boolean(process.env.NACE_API_KEY), claude: Boolean(claude), llm: LLM_MODEL, pan2: Boolean(process.env.REACTOR_API_KEY) }));

app.post("/api/perceive", async (req, res) => {
  const frames = ["f_3.0.jpg", "f_4.2.jpg", "f_7.5.jpg", "f_9.5.jpg"].map(f => "data:image/jpeg;base64," + fs.readFileSync(path.join("public/frames", f)).toString("base64"));
  try {
    const out = await drex({ model: "drex-max-v1.1", images: frames, state: "Four frames from a crash video. Image 1 and 2: exterior at impact. Image 3 and 4: in-cabin camera on the driver.", questions: perceptionQuestions() });
    cache.perceive = out; saveCache();
    res.json({ ...out, cached: false });
  } catch (e) {
    if (cache.perceive) return res.json({ ...cache.perceive, cached: true, error: String(e.message) });
    res.status(500).json({ error: String(e.message) });
  }
});

app.post("/api/analyze", async (req, res) => {
  const { input = {}, perception = {}, compare = true } = req.body ?? {};
  const sim = simulate(input);
  const state = describe(sim, perception);
  const questions = decisionQuestions();
  const key = JSON.stringify(input);
  const [d, l] = await Promise.allSettled([
    drex({ model: process.env.DREX_MODEL || "drex-max-v1.1", state, questions }),
    compare ? llmBaseline(state, questions) : Promise.reject(new Error("skipped")),
  ]);
  const result = {
    sim: { metrics: sim.metrics, risk: sim.risk, input: sim.input },
    state,
    drex: d.status === "fulfilled" ? { ...d.value, cost: drexCost(d.value.usage) } : null,
    drexError: d.status === "rejected" ? String(d.reason.message) : null,
    llm: l.status === "fulfilled" ? l.value : null,
    llmError: l.status === "rejected" ? String(l.reason.message) : null,
  };
  if (result.drex) { cache[key] = { ...cache[key], drex: result.drex }; }
  if (result.llm) { cache[key] = { ...cache[key], llm: result.llm }; }
  if (!result.drex && cache[key]?.drex) { result.drex = { ...cache[key].drex, cached: true }; }
  if (!result.llm && compare) {
    // the LLM key may be unavailable on stage: fall back to a real, earlier recorded LLM run (labeled as recorded)
    const rec = cache[key]?.llm ?? Object.values(cache).map(v => v?.llm).filter(Boolean).at(-1);
    if (rec) result.llm = { ...rec, cached: true };
  }
  saveCache();
  res.json(result);
});

// Dashcam: Drex Max reads one video frame and answers what it sees.
app.post("/api/frame", async (req, res) => {
  const { image, t } = req.body ?? {};
  try {
    const r = await drex({ model: "drex-max-v1.1", images: [image], state: "Image 1 is one frame from an in-cabin camera that watches the driver of a car.", questions: FRAME_Q });
    res.json({ t, answers: r.answers, ms: r.roundTripMs, eval: r.evaluation_time_ms, tokens: r.usage?.input_tokens ?? 0 });
  } catch (e) { res.status(500).json({ t, error: String(e.message) }); }
});

// Mass-casualty triage: many crash variants, every one decided by Drex.
app.post("/api/batch", async (req, res) => {
  const n = Math.min(Number(req.body?.n) || 60, 300);
  const rand = (a, b) => a + Math.random() * (b - a);
  const cases = Array.from({ length: n }, (_, i) => ({ id: i, input: { speedKmh: Math.round(rand(25, 95)), belted: Math.random() > 0.25, airbag: Math.random() > 0.15, age: Math.round(rand(8, 88)) } }));
  const questions = { destination: decisionQuestions().destination, trauma_activation: decisionQuestions().trauma_activation };
  const t0 = performance.now();
  let tokens = 0;
  const results = [];
  const pool = 16;
  let next = 0;
  await Promise.all(Array.from({ length: pool }, async () => {
    while (next < cases.length) {
      const c = cases[next++];
      const sim = simulate(c.input);
      try {
        const r = await drex({ model: process.env.DREX_MODEL || "drex-max-v1.1", state: describe(sim), questions });
        tokens += r.usage?.input_tokens ?? 0;
        results.push({ ...c, metrics: sim.metrics, risk: sim.risk, destination: r.answers.destination.choice, p: r.answers.destination.probabilities, activate: r.answers.trauma_activation.noul, ms: r.roundTripMs });
      } catch (e) { results.push({ ...c, error: String(e.message) }); }
    }
  }));
  const wall = performance.now() - t0;
  res.json({ n, wallMs: wall, cost: (tokens * 0.03) / 1e6, tokens, results: results.sort((a, b) => a.id - b.id) });
});

// ---------- PAN 2: no cabin camera? imagine the crash, then make it obey our physics ----------
app.post("/api/pan2/run", async (req, res) => {
  try {
    const { input, preset, image, n, fix } = req.body ?? {};
    const st = await startRun({ input, preset, imageDataUrl: image, n, fix });
    res.json({ id: st.id });
  } catch (e) { res.status(500).json({ error: String(e.message) }); }
});
app.get("/api/pan2/run/:id", (req, res) => {
  const st = getRun(req.params.id);
  st ? res.json(st) : res.status(404).json({ error: "not found" });
});
app.get("/api/pan2/runs", (_req, res) => res.json(listRuns()));
// side view the cabin camera can't see: real frame -> PAN 2 moves the camera to the side, follows our 3D physics
app.post("/api/pan2/side", async (req, res) => {
  try { const { image, input, car } = req.body ?? {}; const st = await startSideView({ imageDataUrl: image, input, car }); res.json({ id: st.id }); }
  catch (e) { res.status(500).json({ error: String(e.message) }); }
});
app.get("/api/pan2/side/:id", (req, res) => { const st = getSideView(req.params.id); st ? res.json(st) : res.status(404).json({ error: "not found" }); });
app.get("/api/pan2/expect", (req, res) => {
  const input = { speedKmh: Number(req.query.speed) || 56, belted: req.query.belt !== "0", airbag: req.query.bag !== "0", age: Number(req.query.age) || 35 };
  const e = expectation(input);
  res.json({ text: e.text, lean: e.lean, headContact: e.headContact, torsoCm: e.torsoCm });
});

const PORT = Number(process.env.PORT) || 4310;
app.listen(PORT, () => console.log(`Crashzilla on http://localhost:${PORT}`));
