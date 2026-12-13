// Demo mode for the public (static) site.
// On localhost the app talks to the real server. Anywhere else, /api/* calls are answered from
// /demo/cache.json: real server answers recorded locally (scripts/capture.mjs), never live keys.
// ?capture=1 on localhost records every /api answer into window.__cap for capture.mjs.
(() => {
  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const q = new URLSearchParams(location.search);
  const mode = local ? (q.has("capture") ? "capture" : q.has("demo") ? "replay" : "live") : "replay";
  window.__demoMode = mode;
  if (mode === "live") return;
  const real = window.fetch.bind(window);
  const src = () => document.getElementById("src-name")?.textContent || "";
  const parse = (b) => { try { return JSON.parse(b || "{}"); } catch { return {}; } };
  // what identifies an answer: the endpoint + the bits of the request that change it
  const keyOf = (path, body) => {
    const b = parse(body);
    if (path === "/api/analyze") return `analyze|${src()}|${JSON.stringify(b.input)}`;
    if (path === "/api/frame") return `frame|${src()}|${(+b.t).toFixed(2)}`;
    return path;
  };
  const urlOf = (u) => { const x = new URL(typeof u === "string" ? u : u.url, location.href); return { path: x.pathname, full: x.pathname + x.search }; };

  if (mode === "capture") {
    window.__cap = {};
    window.fetch = async (u, o = {}) => {
      const { path } = urlOf(u);
      const r = await real(u, o);
      if (path.startsWith("/api/") && path !== "/api/er/alert") r.clone().json().then((d) => { if (!d.error) window.__cap[keyOf(path, o.body)] = d; }).catch(() => {});
      return r;
    };
    return;
  }

  // ---- replay
  let cache = null;
  const load = () => (cache ??= real("/demo/cache.json").then((r) => r.json()).catch(() => ({})));
  const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json" } });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const ER_KEY = "cz-er-alerts";
  window.fetch = async (u, o = {}) => {
    const { path, full } = urlOf(u);
    if (!path.startsWith("/api/")) return real(u, o);
    const c = await load();
    // ER pager: the dashboard and the pager share alerts through localStorage (same site, any tab)
    if (path === "/api/er/alert") {
      const a = { ...parse(o.body), id: Date.now().toString(36), at: Date.now() };
      const list = [a, ...JSON.parse(localStorage.getItem(ER_KEY) || "[]")].slice(0, 20);
      localStorage.setItem(ER_KEY, JSON.stringify(list));
      return json({ id: a.id });
    }
    if (path === "/api/er/alerts") {
      const list = JSON.parse(localStorage.getItem(ER_KEY) || "[]");
      return json(list.length ? list : c.__erDemo ? [c.__erDemo] : []);
    }
    // PAN 2 side view: replay the real clip PAN 2 made from the Tesla cabin frame
    if (path === "/api/pan2/side") { await wait(400); return json({ id: "demo" }); }
    if (path.startsWith("/api/pan2/side/")) { await wait(2500); return json(c.__side || { status: "error", error: "demo clip missing" }); }
    // PAN 2 lab: start = show the latest finished run
    if (path === "/api/pan2/run" && o.method === "POST") return json({ id: c.__lastRun || "none" });
    const k = keyOf(path, o.body);
    let d = c[k] ?? c[full];
    if (d === undefined && path === "/api/frame") { // nearest frame time from the same video
      const t = +parse(o.body).t, pre = `frame|${src()}|`;
      const best = Object.keys(c).filter((x) => x.startsWith(pre)).sort((a, b) => Math.abs(+a.slice(pre.length) - t) - Math.abs(+b.slice(pre.length) - t))[0];
      d = best && c[best];
    }
    if (d === undefined && path === "/api/analyze") { // closest recorded crash: belt and airbag first, then speed, age, video
      const a = parse(o.body).input || {}, me = src();
      const score = (x) => { const [, s, j] = x.split("|"); const b = parse(j);
        return (b.belted !== a.belted) * 1000 + (b.airbag !== a.airbag) * 1000 + Math.abs((b.speedKmh ?? 56) - (a.speedKmh ?? 56)) * 4 + Math.abs((b.age ?? 35) - (a.age ?? 35)) + (s !== me) * 2 + Math.abs((b.pulseMs ?? 91) - (a.pulseMs ?? 91)) * 0.1; };
      const best = Object.keys(c).filter((x) => x.startsWith("analyze|")).sort((x, y) => score(x) - score(y))[0];
      d = best && c[best];
    }
    if (d === undefined) d = c[path] ?? Object.entries(c).find(([x]) => x.startsWith(path))?.[1];
    if (d === undefined) return json({ error: "not in the demo recording" }, 404);
    if (path === "/api/analyze") await wait(380); // roughly Drex's real round trip
    if (path === "/api/frame") await wait(120);
    return json(d);
  };
})();
