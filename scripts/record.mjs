// Records the dashboard in headless Chrome via the DevTools protocol (screencast frames + timestamps).
// usage: node scripts/record.mjs <scenario> <outDir>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const [scenario, out, dprArg] = process.argv.slice(2);
const DPR = +(dprArg || 1);
fs.mkdirSync(out, { recursive: true });
const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', `--remote-debugging-port=${port}`, '--window-size=1920,1080', '--autoplay-policy=no-user-gesture-required',
  '--hide-scrollbars', '--use-angle=metal', '--enable-gpu', `--user-data-dir=/tmp/cz-rec-${port}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 40; i++) { try { const t = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); const pg = t.find((x) => x.type === 'page'); if (pg) { ws = new WebSocket(pg.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0; const pend = new Map(); const frames = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
  if (m.method === 'Page.screencastFrame') {
    const f = `${out}/f${String(frames.length).padStart(5, '0')}.jpg`;
    fs.writeFileSync(f, Buffer.from(m.params.data, 'base64'));
    frames.push({ f, t: m.params.metadata.timestamp });
    send('Page.screencastFrameAck', { sessionId: m.params.sessionId });
  }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = (expr) => send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }).then((r) => r?.result?.value);
const until = async (expr, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await js(expr)) return true; await sleep(150); } return false; };
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: DPR, mobile: false });
await send('Page.navigate', { url: scenario === 'er' ? 'http://localhost:4310/er?replay=1&delay=3800&accept=4200' : 'http://localhost:4310/app' });
await until(scenario === 'er' ? 'document.readyState==="complete"' : 'document.readyState==="complete" && !!document.querySelector("#btn-cut25")');
await sleep(2500);
const click = (sel) => js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); e && e.click(); return !!e})()`);
await send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1920 * DPR, maxHeight: 1080 * DPR, everyNthFrame: 1 });
await sleep(800);
if (scenario === 'cut') {
  await click('.src[data-src="/media/prius.mp4"]'); await sleep(1200);
  await click('#btn-cut25');
  await until('!!document.querySelector("#cut-reveal")', 40000); await sleep(1500);
  await click('#cut-reveal'); await sleep(500);
  await until('document.querySelector("#vid").paused', 30000); await sleep(2500);
} else if (scenario === 'scan') {
  await sleep(600); await click('#btn-scan');
  await until('document.querySelectorAll("#scan-out .chip").length > 0', 90000); await sleep(1500);
  await click('#btn-run'); await sleep(15000);
} else if (scenario === 'unbelted') {
  await sleep(600); await click('#btn-scan');
  await until('document.querySelectorAll("#scan-out .chip").length > 0', 90000); await sleep(1200);
  await js(`[...document.querySelectorAll('.scen button')].find(b=>b.textContent.includes('NO SEAT BELT')).click()`); await sleep(15000);
} else if (scenario === 'er') {
  await sleep(14000);
} else if (scenario === 'side') {
  await js(`(()=>{ document.getElementById('side').classList.remove('hidden'); document.getElementById('side-start').src='/pan2side/side-mxmdy29a/start.jpg'; document.getElementById('side-plan').textContent='…'; document.getElementById('side-vid').textContent='PAN 2 · RENDERING…'; return 1 })()`);
  await sleep(1800);
  await js(`(()=>{ document.getElementById('side-plan').textContent=${JSON.stringify(process.env.PLAN || '')}; const d=document.getElementById('side-vid'); d.outerHTML='<video id="side-vid" src="/pan2side/side-mxmdy29a/output.mp4" autoplay muted playsinline></video>'; return 1 })()`);
  await sleep(9000);
} else if (scenario === 'run') {
  await click('#btn-run');
  await sleep(14000);
}
await send('Page.stopScreencast'); await sleep(300);
// concat list with real durations
const lines = [];
for (let i = 0; i < frames.length; i++) { lines.push(`file '${frames[i].f.split('/').pop()}'`); const d = i + 1 < frames.length ? frames[i + 1].t - frames[i].t : 0.04; lines.push(`duration ${Math.max(0.001, d).toFixed(4)}`); }
fs.writeFileSync(`${out}/list.txt`, lines.join('\n') + '\n');
console.log(scenario, frames.length, 'frames', frames.length ? (frames.at(-1).t - frames[0].t).toFixed(1) + 's' : '');
ws.close(); chrome.kill();
