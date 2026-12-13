// FastPAN2 client (Reactor Generations API). Server-side only: never ship REACTOR_API_KEY to the browser.
// Docs: https://docs.reactor.inc/preview/fast-pan2-8q4x2m/overview
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename, join, extname } from 'node:path';

const BASE = 'https://api.reactor.inc';
const MODEL = 'reactor/fast-pan2';
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function headers() {
  const key = process.env.REACTOR_API_KEY;
  if (!key) throw new Error('REACTOR_API_KEY missing in .env');
  return { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
}

// POST /files declares the upload, then PUT the bytes to the signed URL (no API key on the PUT).
export async function uploadImage(path) {
  const data = await readFile(path);
  const mime = MIME[extname(path).toLowerCase()] || 'image/png';
  const res = await fetch(`${BASE}/files`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ name: basename(path), size: data.length, mime_type: mime }),
  });
  if (!res.ok) throw new Error(`upload ${res.status}: ${await res.text()}`);
  const file = await res.json();
  const put = await fetch(file.presigned_url, { method: 'PUT', headers: { 'Content-Type': mime }, body: data });
  if (!put.ok) throw new Error(`upload PUT ${put.status}: ${await put.text()}`);
  return file.file_id;
}

// prompt: plain text (mode 'rewrite') or a structured caption object/string (mode 'raw').
export async function submit({ prompt, seconds = 5, seed = 1000, startingFrame, mode = 'rewrite' }) {
  const input = {
    prompt: typeof prompt === 'string' ? prompt : JSON.stringify(prompt),
    seconds,
    seed,
    prompt_mode: mode,
  };
  if (startingFrame) input.starting_frame = startingFrame;
  // Reactor allows a burst of 3 back-to-back submissions: on 429 wait the advised time and retry
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${BASE}/generations`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ model: MODEL, input }),
    });
    if (res.ok) return res.json(); // { id, status: 'queued' }
    const text = await res.text();
    if (res.status === 429 && attempt < 8) {
      let wait = Number(res.headers.get('retry-after')) || 0;
      try { wait = Math.max(wait, JSON.parse(text).retry_after_seconds ?? 0); } catch {}
      await sleep((Math.max(wait, 1) + Math.random() * 2) * 1000);
      continue;
    }
    throw new Error(`submit ${res.status}: ${text}`);
  }
}

export async function waitFor(gen, { onStatus } = {}) {
  let retry = 5;
  while (gen.status === 'queued' || gen.status === 'running') {
    await sleep(retry * 1000);
    const res = await fetch(`${BASE}/generations/${gen.id}`, { headers: headers() });
    retry = Number(res.headers.get('retry-after')) || 5;
    if (res.status === 429 || res.status === 503) continue; // failed poll, not a failed generation
    if (!res.ok) throw new Error(`poll ${res.status}: ${await res.text()}`);
    gen = await res.json();
    onStatus?.(gen.status);
  }
  if (gen.status !== 'succeeded') throw new Error(`generation ${gen.id} ${gen.status}: ${JSON.stringify(gen.error)}`);
  return gen;
}

// Downloads output.mp4, last_frame.png, result.json; returns the clip info (caption, rewrite_status).
export async function download(gen, folder) {
  await mkdir(folder, { recursive: true });
  for (const f of gen.files) {
    const res = await fetch(f.url);
    if (!res.ok) throw new Error(`download ${f.name} ${res.status}`);
    await writeFile(join(folder, f.name), Buffer.from(await res.arrayBuffer()));
  }
  const result = JSON.parse(await readFile(join(folder, 'result.json'), 'utf8'));
  const msg = result.messages?.find((m) => m.type === 'clip_generated');
  return msg?.data?.clip ?? null;
}

export async function generate(opts, folder, log = console.log) {
  const t0 = Date.now();
  const gen = await submit(opts);
  log(`  submitted ${gen.id}`);
  const done = await waitFor(gen, { onStatus: (s) => log(`  ${gen.id} ${s}`) });
  const clip = await download(done, folder);
  return { id: gen.id, seconds: (Date.now() - t0) / 1000, clip, folder };
}
