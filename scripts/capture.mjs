// Records every real /api answer the dashboard gets, into public/demo/cache.json, for the static public site.
// usage: node scripts/capture.mjs   (needs the local server on :4310)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { sidePlan } from '../lib/sideview.js';
const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', `--remote-debugging-port=${port}`, '--window-size=1920,1080', '--autoplay-policy=no-user-gesture-required',
  '--hide-scrollbars', '--use-angle=metal', '--enable-gpu', `--user-data-dir=/tmp/cz-rec-${port}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 40; i++) { try { const t = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); const pg = t.find((x) => x.type === 'page'); if (pg) { ws = new WebSocket(pg.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0; const pend = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = (expr) => send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }).then((r) => r?.result?.value);
const until = async (expr, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await js(expr)) return true; await sleep(150); } return false; };
await send('Page.enable'); await send('Runtime.enable');
const B = 'http://localhost:4310';
await send('Page.navigate', { url: B + '/app?capture=1' });
await until('document.readyState==="complete" && !!document.querySelector("#btn-cut25")');
await sleep(4000);
const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
const idle = () => until('!/deciding|thinking/.test(document.getElementById("t-drex").textContent + document.getElementById("t-llm").textContent)', 90000);
const count = () => js('Object.keys(window.__cap).length');
for (const s of ['/media/cabin.mp4', '/media/mercedes.mp4', '/media/prius.mp4']) {
  await click(`.src[data-src="${s}"]`); await sleep(2500);
  await click('#btn-scan');
  await until('document.querySelectorAll("#scan-out .chip").length > 0', 180000); await sleep(1500); await idle();
  console.log(s, 'scanned', await count());
  for (let i = 0; i < 6; i++) { await js(`document.querySelectorAll('.scen button')[${i}].click()`); await sleep(1500); await idle(); await sleep(500); }
  console.log(s, 'scenarios', await count());
}
const cap = await js('window.__cap');
const get = async (u) => { const r = await fetch(B + u); return r.ok ? r.json() : undefined; };
cap['/api/status'] = await get('/api/status');
const runs = await get('/api/pan2/runs'); cap['/api/pan2/runs'] = runs;
for (const r of runs || []) cap['/api/pan2/run/' + r.id] = await get('/api/pan2/run/' + r.id);
cap.__lastRun = (runs || []).find((r) => r.status === 'done')?.id;
for (const sp of [32, 56, 90]) for (const belt of [0, 1]) for (const bag of [0, 1]) for (const age of [8, 35, 78]) {
  const u = `/api/pan2/expect?speed=${sp}&belt=${belt}&bag=${bag}&age=${age}`; const d = await get(u); if (d) cap[u] = d;
}
cap.__side = { status: 'done', plan: sidePlan({ speedKmh: 56, belted: true, airbag: true, age: 35 }).text, video: '/pan2side/side-mxmdy29a/output.mp4' };
const al = (await get('/api/er/alerts')) || []; cap.__erDemo = al.find((a) => !a.belted) ?? al[0];
fs.mkdirSync('public/demo', { recursive: true });
fs.writeFileSync('public/demo/cache.json', JSON.stringify(cap));
console.log('saved', Object.keys(cap).length, 'answers,', (fs.statSync('public/demo/cache.json').size / 1e6).toFixed(1), 'MB');
chrome.kill(); process.exit(0);
