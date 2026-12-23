/* Big Sky Runs: the painted trail map, your GPS dot on it, and the lifts to your next run. No libraries. */
(function () {
  "use strict";
  const D = window.BIGSKY, M = window.BSMAP, WP = M.warp;
  const $ = (s) => document.querySelector(s), $$ = (s) => Array.from(document.querySelectorAll(s));
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const params = new URLSearchParams(location.search);

  // ---------- GPS -> picture (thin-plate spline fitted to lifts and highlighted runs) ----------
  const U = (r2) => (r2 <= 0 ? 0 : r2 * Math.log(r2) * 0.5);
  function g2p(lat, lon) {
    const x = ((lon - WP.lon0) * WP.kx) / WP.s, y = ((lat - WP.lat0) * WP.ky) / WP.s, n = WP.pts.length;
    let u = WP.wu[n] + WP.wu[n + 1] * x + WP.wu[n + 2] * y, v = WP.wv[n] + WP.wv[n + 1] * x + WP.wv[n + 2] * y;
    for (let i = 0; i < n; i++) { const dx = x - WP.pts[i][0], dy = y - WP.pts[i][1], k = U(dx * dx + dy * dy); u += WP.wu[i] * k; v += WP.wv[i] * k; }
    return [u, v];
  }
  const KX = 111320 * Math.cos((45.29 * Math.PI) / 180), KY = 111320;
  const metres = (a, b) => Math.hypot((a[1] - b[1]) * KX, (a[0] - b[0]) * KY);
  function pxPerM(p) { const a = g2p(p[0], p[1]), b = g2p(p[0] + 50 / KY, p[1]), c = g2p(p[0], p[1] + 50 / KX); return (Math.hypot(a[0] - b[0], a[1] - b[1]) + Math.hypot(a[0] - c[0], a[1] - c[1])) / 100; }
  const inResort = (p) => p[0] > 45.255 && p[0] < 45.33 && p[1] > -111.475 && p[1] < -111.36;
  function distToSeg(p, a, b) {
    const P = [(p[1] - a[1]) * KX, (p[0] - a[0]) * KY], B = [(b[1] - a[1]) * KX, (b[0] - a[0]) * KY];
    const L = B[0] * B[0] + B[1] * B[1], t = L ? Math.max(0, Math.min(1, (P[0] * B[0] + P[1] * B[1]) / L)) : 0;
    return Math.hypot(P[0] - t * B[0], P[1] - t * B[1]);
  }
  const distToLine = (p, g) => { let d = Infinity; for (let i = 0; i < g.length - 1; i++) d = Math.min(d, distToSeg(p, g[i], g[i + 1])); return g.length === 1 ? metres(p, g[0]) : d; };

  // ---------- data ----------
  const HUB = Object.fromEntries(D.hubs.map((h) => [h.id, h]));
  const SHORT = { MV: "Mountain Village", B2: "Powder Seeker base", CHB: "Challenger base", IHB: "Iron Horse base", MDT: "Madison 8 top", LTB: "Lone Tree base",
    MDB: "Madison Base", AND: "Andesite top", TWB: "Thunder Wolf base", SCT: "Swift Current top", PST: "Powder Seeker top", CHT: "Challenger top",
    IHT: "Iron Horse top", LTT: "Lone Tree top", SHB: "Shedhorn base", SHT: "Shedhorn top" };
  const RUNS_BY_NAME = {};
  for (const r of D.runs) if (r.n) (RUNS_BY_NAME[r.n] = RUNS_BY_NAME[r.n] || []).push(r.g);
  const NAMES = Object.keys(RUNS_BY_NAME).filter((n) => n.length >= 4).sort((a, b) => b.length - a.length);
  for (const c of D.courses) c.lines = typeof c.geom === "string" ? JSON.parse(c.geom) : c.geom;
  // run lines named in `names`, kept only where they lie between points a and b (box grown by pad metres)
  function linesBetween(names, a, b, pad) {
    const lo = [Math.min(a[0], b[0]) - pad / KY, Math.min(a[1], b[1]) - pad / KX], hi = [Math.max(a[0], b[0]) + pad / KY, Math.max(a[1], b[1]) + pad / KX];
    const inBox = (p) => p[0] >= lo[0] && p[0] <= hi[0] && p[1] >= lo[1] && p[1] <= hi[1];
    const out = [];
    for (const n of names) for (const g of RUNS_BY_NAME[n] || []) {
      let cur = [];
      for (const p of g) { if (inBox(p)) cur.push(p); else { if (cur.length > 1) out.push(cur); cur = []; } }
      if (cur.length > 1) out.push(cur);
    }
    return out;
  }
  const namesIn = (text, skip) => { const t = text || "", got = []; for (const n of NAMES) if (n !== skip && t.includes(n) && !got.some((g) => g.includes(n))) got.push(n); return got; };
  for (const s of D.ski) s.lines = linesBetween(s.runs, HUB[s.from].pt, HUB[s.to].pt, 400);

  // ---------- time + routing ----------
  function nowMin() {
    const t = params.get("time"); // testing: ?time=14:30
    if (t && /^\d{1,2}:\d{2}$/.test(t)) { const [h, m] = t.split(":").map(Number); return h * 60 + m; }
    const d = new Date(); return d.getHours() * 60 + d.getMinutes();
  }
  function planClock() { const m = nowMin(); return m >= 16 * 60 || m < 5 * 60 ? { t: 9 * 60, off: true } : { t: m, off: false }; }
  const hm = (m) => { m = Math.round(m); const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, "0"); return `${((h + 11) % 12) + 1}:${mm}`; };
  const toMin = (s) => { if (!s) return null; const [h, m] = s.split(":").map(Number); return h * 60 + m; };
  // the group asked to avoid slow lifts without wind protection where possible
  const liftPenalty = (l) => (l.bubble || l.enclosed ? (l.fast ? 1 : 1.4) : l.fast ? 1.6 : 3.2);
  function route(src, dst, startClock) {
    const E = [];
    for (const l of D.lifts) E.push({ from: l.from, to: l.to, type: "lift", lift: l, mins: l.ride + 3 });
    for (const s of D.ski) E.push({ from: s.from, to: s.to, type: "ski", ski: s, mins: s.mins });
    const best = { [src]: 0 }, clock = { [src]: startClock }, prev = {}, pq = [[0, src]], done = new Set();
    while (pq.length) {
      pq.sort((a, b) => a[0] - b[0]); const [c, u] = pq.shift();
      if (done.has(u)) continue; done.add(u); if (u === dst) break;
      for (const e of E) {
        if (e.from !== u) continue;
        let t = clock[u], cost = c, wait = 0;
        if (e.type === "lift") {
          const o = toMin(e.lift.open), cl = toMin(e.lift.close);
          if (e.lift.status === "Closed") continue;
          if (o != null && t < o) wait = o - t;
          if (cl != null && t + wait > cl - 2) continue;
          t += wait + e.mins; cost += wait * 0.3 + e.mins * liftPenalty(e.lift);
        } else { t += e.mins; cost += e.mins; }
        if (best[e.to] == null || cost < best[e.to]) { best[e.to] = cost; clock[e.to] = t; prev[e.to] = { e, from: u, wait }; pq.push([cost, e.to]); }
      }
    }
    if (best[dst] == null) return null;
    const steps = []; let x = dst;
    while (x !== src) { const p = prev[x]; steps.unshift(p); x = p.from; }
    return { steps, arrive: clock[dst] };
  }

  // ---------- state ----------
  const S = { pos: null, acc: null, t: 0, err: null, follow: false, sel: null, start: null, kind: "black", v: { s: 0.2, tx: 0, ty: 0 }, ppm: 1 };
  try { const sv = JSON.parse(localStorage.getItem("bs2") || "{}"); S.sel = sv.sel || null; S.kind = sv.kind || "black"; } catch (e) {}
  const save = () => { try { localStorage.setItem("bs2", JSON.stringify({ sel: S.sel, kind: S.kind })); } catch (e) {} };

  // where am I, and which key point should directions start from?
  function locate(p) {
    let hub = null; for (const h of D.hubs) { const d = metres(p, h.pt); if (!hub || d < hub.d) hub = { h, d }; }
    if (hub.d < 90) return { start: hub.h, label: SHORT[hub.h.id] };
    const tol = Math.max(30, Math.min(S.acc || 30, 80)) + 15; let best = null;
    const consider = (d, start, label) => { if (d <= tol && (!best || d < best.d)) best = { d, start, label }; };
    for (const l of D.lifts) consider(distToLine(p, l.geom) * 1.3, HUB[l.to], l.name); // lifts: prefer a run if equally close
    for (const c of D.courses) for (const g of c.lines) consider(distToLine(p, g), HUB[c.end], c.name);
    for (const s of D.ski) for (const g of s.lines) consider(distToLine(p, g), HUB[s.to], s.runs.find((n) => (RUNS_BY_NAME[n] || []).some((x) => distToLine(p, x) <= tol)) || s.runs[0]);
    if (best) return best;
    // on some other run: follow it downhill (map data draws runs top to bottom) until it reaches a key point
    let run = null; for (const r of D.runs) { const d = distToLine(p, r.g); if (d <= tol && (!run || d < run.d)) run = { d, r }; }
    if (!run) return { start: hub.h, label: "" };
    return { start: downhill(run.r), label: run.r.n || "" };
  }
  function downhill(r0) {
    const seen = new Set([r0]); let r = r0;
    for (let hop = 0; hop < 8; hop++) {
      const end = r.g[r.g.length - 1];
      let nh = null; for (const h of D.hubs) { const d = metres(end, h.pt); if (!nh || d < nh.d) nh = { h, d }; }
      if (nh.d < 250) return nh.h;
      let next = null;
      for (const x of D.runs) if (!seen.has(x)) for (let i = 0; i < x.g.length - 1; i++) if (metres(end, x.g[i]) < 35) { next = x; break; }
      if (!next) return nh.h;
      seen.add(next); r = next;
    }
    let nh = null; const end = r.g[r.g.length - 1]; for (const h of D.hubs) { const d = metres(end, h.pt); if (!nh || d < nh.d) nh = { h, d }; }
    return nh.h;
  }
  function startHub() {
    if (S.start) return HUB[S.start];
    if (S.pos && inResort(S.pos)) return locate(S.pos).start;
    return null;
  }

  // ---------- canvas map ----------
  const cv = $("#map"), ctx = cv.getContext("2d");
  let W = 0, H = 0, dpr = 1, raf = 0;
  const tiles = M.tiles.map((t) => { const img = new Image(); img.onload = () => { t.ok = true; redraw(); }; img.src = t.src; return Object.assign(t, { img }); });
  function resize() { dpr = Math.min(window.devicePixelRatio || 1, 3); W = innerWidth; H = innerHeight; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); clampView(); redraw(); }
  const sheetH = () => $("#sheet").offsetHeight || 120;
  const sMin = () => Math.min(W / M.w, (H - sheetH()) / M.h);
  function clampView() {
    const v = S.v; v.s = Math.max(sMin() * 0.9, Math.min(2.5, v.s));
    const iw = M.w * v.s, ih = M.h * v.s, padX = W * 0.5, padY = (H - sheetH()) * 0.5;
    v.tx = Math.min(padX, Math.max(W - padX - iw, v.tx)); v.ty = Math.min(padY + 60, Math.max(H - sheetH() - padY - ih, v.ty));
  }
  const toScr = (q) => [S.v.tx + q[0] * S.v.s, S.v.ty + q[1] * S.v.s];
  function redraw() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); }
  let ROUTE = null; // {segs:[{kind, pts:[[u,v]...]}], marks:[{n, q, lift}], box}
  function draw() {
    const v = S.v;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = "#e9edf1"; ctx.fillRect(0, 0, W, H);
    ctx.setTransform(dpr * v.s, 0, 0, dpr * v.s, dpr * v.tx, dpr * v.ty);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    for (const t of tiles) if (t.ok) ctx.drawImage(t.img, t.x, 0, t.w, M.h);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (ROUTE) {
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      for (const pass of [0, 1]) for (const sg of ROUTE.segs) {
        ctx.beginPath(); sg.pts.forEach((q, i) => { const p = toScr(q); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); });
        const wid = sg.kind === "course" ? 8 : 5;
        if (pass === 0) { ctx.setLineDash([]); ctx.strokeStyle = "rgba(255,255,255,.95)"; ctx.lineWidth = wid + 5; }
        else { ctx.setLineDash(sg.kind === "lift" ? [10, 7] : sg.kind === "exit" ? [3, 7] : []); ctx.strokeStyle = sg.kind === "lift" ? "#0f2236" : "#e6007e"; ctx.lineWidth = wid; }
        ctx.stroke();
      }
      ctx.setLineDash([]);
      for (const mk of ROUTE.marks) {
        const p = toScr(mk.q);
        ctx.beginPath(); ctx.arc(p[0], p[1], 13, 0, 7); ctx.fillStyle = mk.lift ? "#0f2236" : "#e6007e"; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = "#fff"; ctx.stroke();
        ctx.fillStyle = "#fff"; ctx.font = "800 14px -apple-system,system-ui,sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(mk.n, p[0], p[1] + 0.5);
      }
    }
    if (S.pos && inResort(S.pos)) {
      const p = toScr(g2p(S.pos[0], S.pos[1]));
      const stale = Date.now() - S.t > 60000;
      // ring = GPS accuracy + about 20 m for how closely the painting can be matched to GPS
      const r = Math.max(14, ((S.acc || 20) + 20) * S.ppm * v.s);
      ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 7); ctx.fillStyle = "rgba(21,101,192,.16)"; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(21,101,192,.6)"; ctx.stroke();
      ctx.beginPath(); ctx.arc(p[0], p[1], 9, 0, 7); ctx.fillStyle = stale ? "#8a96a3" : "#1565c0"; ctx.fill(); ctx.lineWidth = 3.5; ctx.strokeStyle = "#fff"; ctx.stroke();
    }
  }
  function zoomAt(f, x, y) { const v = S.v, ns = Math.max(sMin() * 0.9, Math.min(2.5, v.s * f)), k = ns / v.s; v.tx = x - (x - v.tx) * k; v.ty = y - (y - v.ty) * k; v.s = ns; clampView(); redraw(); }
  function centerOnPic(q, s) { if (s) S.v.s = s; S.v.tx = W / 2 - q[0] * S.v.s; S.v.ty = (H - sheetH()) / 2 + 20 - q[1] * S.v.s; clampView(); redraw(); }
  function fitBox(b) {
    const top = 70, bot = sheetH() + 16, aw = W - 40, ah = H - top - bot;
    const s = Math.min(1.2, aw / Math.max(60, b[2] - b[0]), ah / Math.max(60, b[3] - b[1]));
    S.v.s = s; S.v.tx = W / 2 - ((b[0] + b[2]) / 2) * s; S.v.ty = top + ah / 2 - ((b[1] + b[3]) / 2) * s; clampView(); redraw();
  }
  // gestures: drag, pinch, double-tap, wheel
  const ptr = new Map(); let pinch = null, moved = 0, lastTap = 0;
  cv.addEventListener("pointerdown", (e) => { cv.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; });
  cv.addEventListener("pointermove", (e) => {
    if (!ptr.has(e.pointerId)) return;
    const pr = ptr.get(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptr.size === 1) { const dx = e.clientX - pr[0], dy = e.clientY - pr[1]; moved += Math.abs(dx) + Math.abs(dy); if (moved > 6) setFollow(false); S.v.tx += dx; S.v.ty += dy; clampView(); redraw(); }
    else if (ptr.size === 2) {
      const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2; moved = 99; setFollow(false);
      if (pinch) { S.v.tx += mx - pinch.mx; S.v.ty += my - pinch.my; zoomAt(d / pinch.d, mx, my); }
      pinch = { d, mx, my };
    }
  });
  const up = (e) => {
    ptr.delete(e.pointerId); if (ptr.size < 2) pinch = null;
    if (e.type === "pointerup" && ptr.size === 0 && moved < 6) { const now = Date.now(); if (now - lastTap < 320) { zoomAt(2, e.clientX, e.clientY); lastTap = 0; } else lastTap = now; }
  };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  cv.addEventListener("wheel", (e) => { e.preventDefault(); zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX, e.clientY); }, { passive: false });
  $("#btnIn").onclick = () => zoomAt(1.6, W / 2, (H - sheetH()) / 2);
  $("#btnOut").onclick = () => zoomAt(1 / 1.6, W / 2, (H - sheetH()) / 2);
  function setFollow(on) { S.follow = on; $("#btnMe").classList.toggle("on", on); }
  $("#btnMe").onclick = () => {
    if (!S.pos) { startGPS(); return; }
    if (!inResort(S.pos)) return;
    setFollow(true); centerOnPic(g2p(S.pos[0], S.pos[1]), Math.max(S.v.s, W / 1300));
  };
  addEventListener("resize", resize);

  // ---------- GPS ----------
  function pill() {
    const el = $("#gps"); el.className = "pill";
    let cls = "", txt;
    if (S.err) { cls = "bad"; txt = S.err; }
    else if (!S.pos) txt = "Locating…";
    else if (!inResort(S.pos)) { cls = "rough"; txt = "Not at Big Sky"; }
    else {
      const age = (Date.now() - S.t) / 1000, a = Math.round(S.acc);
      cls = a <= 25 && age < 60 ? "good" : a <= 75 && age < 180 ? "rough" : "bad";
      const where = locate(S.pos).label;
      txt = `±${a} m${age > 60 ? ` · ${Math.round(age / 60)} min old` : ""}${where ? " · " + where : ""}`;
    }
    if (cls) el.classList.add(cls);
    el.innerHTML = `<span class="dot"></span>${esc(txt)}`;
  }
  let watchId = null;
  function startGPS() {
    const sim = params.get("sim"); // testing: ?sim=lat,lon,acc
    if (sim) { const [la, lo, ac] = sim.split(",").map(Number); onFix(la, lo, ac || 10, Date.now()); return; }
    if (!("geolocation" in navigator)) { S.err = "No GPS here"; pill(); return; }
    if (!window.isSecureContext) { S.err = "Needs https"; pill(); return; }
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    S.err = null; pill();
    watchId = navigator.geolocation.watchPosition(
      (p) => onFix(p.coords.latitude, p.coords.longitude, p.coords.accuracy, p.timestamp || Date.now()),
      (e) => { S.err = e.code === 1 ? "Location off · tap" : "No GPS fix · tap"; pill(); },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 30000 }
    );
  }
  let firstFix = true, lastStart = null;
  function onFix(la, lo, acc, t) {
    S.err = null; S.pos = [la, lo]; S.acc = acc; S.t = t;
    if (inResort(S.pos)) {
      S.ppm = pxPerM(S.pos);
      if (firstFix && !S.sel) { setFollow(true); centerOnPic(g2p(la, lo), W / 1300); }
      else if (S.follow) centerOnPic(g2p(la, lo));
    }
    firstFix = false; pill(); redraw();
    const sh = startHub(), id = sh && sh.id;
    if (id !== lastStart) { lastStart = id; renderSheet(false); if (!$("#picker").hidden) renderPicker(); }
  }
  $("#gps").onclick = () => { if (S.err || !S.pos) startGPS(); else $("#btnMe").onclick(); };
  setInterval(() => { pill(); redraw(); }, 10000);

  // ---------- UI bits ----------
  function sym(r) {
    if (r === "green") return '<span class="sym"><i class="cir"></i></span>';
    if (r === "blue") return '<span class="sym"><i class="sq"></i></span>';
    if (r === "dblue") return '<span class="sym"><i class="sq"></i><i class="sq"></i></span>';
    return '<span class="sym"><i class="dia"></i></span>';
  }
  function liftChip(l) {
    if (l.enclosed) return '<span class="c bub">Gondola</span>';
    if (l.bubble) return '<span class="c bub">Bubble</span>';
    return l.fast ? '<span class="c fast">Fast · no bubble</span>' : '<span class="c slow">Slow · no bubble</span>';
  }
  const plan = (c, from, clock) => (from === c.start ? { steps: [], arrive: clock } : route(from, c.start, clock));

  // ---------- run picker ----------
  function renderPicker() {
    const from = startHub(), pc = planClock();
    const list = D.courses.filter((c) => (S.kind === "black" ? c.kind === "black" : c.kind !== "black"));
    const groups = {};
    for (const c of list) { const g = S.kind === "black" ? c.area : c.kind === "blue" ? "Blue" : "Double blue"; (groups[g] = groups[g] || []).push(c); }
    let h = "";
    for (const [g, cs] of Object.entries(groups)) {
      h += `<h3>${esc(g)}</h3>`;
      for (const c of cs) {
        const r = plan(c, from ? from.id : "MV", pc.t);
        const t = c.status === "Closed" ? '<span class="c red">closed</span>' : !r ? '<span class="c red">no lift now</span>' : `${Math.max(1, Math.round(r.arrive - pc.t))} min`;
        h += `<button class="row ${S.sel === c.id ? "sel" : ""}" data-id="${c.id}">${sym(c.rating === "black?" ? "black" : c.rating)}<span class="nm">${esc(c.name)}${c.rating === "black?" ? ' <span class="c q">rating?</span>' : ""}</span><span class="t">${t}</span></button>`;
      }
    }
    $("#plist").innerHTML = h;
    $$("#plist .row").forEach((b) => (b.onclick = () => { S.sel = b.dataset.id; save(); $("#picker").hidden = true; renderSheet(true); }));
    $$(".seg button").forEach((b) => b.classList.toggle("on", b.dataset.k === S.kind));
  }
  $$(".seg button").forEach((b) => (b.onclick = () => { S.kind = b.dataset.k; save(); renderPicker(); }));
  $("#pclose").onclick = () => { $("#picker").hidden = true; };
  const openPicker = () => { renderPicker(); $("#picker").hidden = false; $("#plist").scrollTop = 0; };

  // ---------- directions sheet ----------
  const pic = (g) => g.map((p) => g2p(p[0], p[1]));
  function renderSheet(fit) {
    const el = $("#sheet"), c = S.sel && D.courses.find((x) => x.id === S.sel);
    if (!c) { ROUTE = null; el.innerHTML = `<button class="big" id="choose">Choose next run</button>`; $("#choose").onclick = openPicker; afterSheet(); return; }
    const pc = planClock(), from = startHub(), fromId = from ? from.id : "MV";
    const r = plan(c, fromId, pc.t);
    const opts = `<option value="">${S.pos && inResort(S.pos) ? "Me" : "Mountain Village"}${from && !S.start && S.pos ? " (" + esc(SHORT[from.id]) + ")" : ""}</option>` + D.hubs.map((h) => `<option value="${h.id}" ${S.start === h.id ? "selected" : ""}>${esc(SHORT[h.id])}</option>`).join("");
    let h = `<div class="hdr">${sym(c.rating === "black?" ? "black" : c.rating)}<span class="nm" id="nmBtn">${esc(c.name)}</span>`;
    h += r ? `<span class="t">${pc.off ? "from 9:00 · " : ""}${Math.max(1, Math.round(r.arrive - pc.t))} min</span>` : "";
    h += `<button class="x" id="chg">Change</button></div>`;
    h += `<div class="from">From <select id="fromSel">${opts}</select>${c.status === "Closed" ? '<span class="c red">closed 22 Dec</span>' : ""}${c.rating === "black?" ? '<span class="c q">rating unconfirmed</span>' : ""}</div>`;
    const segs = [], marks = []; let n = 0, t = pc.t;
    h += `<ol class="steps">`;
    if (!r) h += `<li><span class="n">!</span><div class="st"><b>No lift route now.</b></div></li>`;
    else {
      for (const st of r.steps) {
        n++;
        if (st.e.type === "lift") {
          const l = st.e.lift, cl = toMin(l.close); t += (st.wait || 0) + st.e.mins;
          h += `<li data-i="${segs.length}"><span class="n lift">${n}</span><div class="st"><b>${esc(l.name)}</b> ${liftChip(l)}${st.wait > 0 ? ` <span class="c fast">opens ${hm(toMin(l.open))}</span>` : ""}${cl - t < 45 ? ` <span class="c red">last chair ${hm(cl)}</span>` : ""}</div></li>`;
          segs.push({ kind: "lift", pts: pic(l.geom) }); marks.push({ n, q: g2p(l.geom[0][0], l.geom[0][1]), lift: true });
        } else {
          const s = st.e.ski; t += st.e.mins;
          h += `<li data-i="${segs.length}"><span class="n">${n}</span><div class="st">${sym(s.rating)}<b>${esc(s.runs.join(" → "))}</b><div class="sub">to ${esc(SHORT[s.to])}</div></div></li>`;
          const i0 = segs.length;
          for (const g of s.lines) segs.push({ kind: "ski", pts: pic(g) });
          if (segs.length === i0) segs.push({ kind: "ski", pts: [g2p(...HUB[s.from].pt), g2p(...HUB[s.to].pt)] });
          marks.push({ n, q: g2p(...HUB[s.from].pt) });
        }
      }
      n++;
      const hub = HUB[c.start];
      // approach runs, cut off where the course drops in, joined up to the lift top
      const appr = linesBetween(namesIn(c.approach, c.name), hub.pt, c.startPt, 150).map((g) => {
        let k = 0; g.forEach((p, i) => { if (metres(p, c.startPt) < metres(g[k], c.startPt)) k = i; });
        return g.slice(0, k + 1);
      }).filter((g) => g.length > 1);
      const i0 = segs.length;
      if (appr.length) {
        let near = null; for (const g of appr) for (const p of [g[0], g[g.length - 1]]) if (!near || metres(p, hub.pt) < metres(near, hub.pt)) near = p;
        if (metres(near, hub.pt) > 15) segs.push({ kind: "approach", pts: pic([hub.pt, near]) });
      }
      for (const g of appr) segs.push({ kind: "approach", pts: pic(g) });
      for (const g of c.lines) segs.push({ kind: "course", pts: pic(g) });
      h += `<li data-i="${i0}"><span class="n">${n}</span><div class="st">${sym(c.rating === "black?" ? "black" : c.rating)}<b>${esc(c.name)}</b><div class="sub">${esc(c.approach)}</div></div></li>`;
      marks.push({ n, q: g2p(...(appr.length ? hub.pt : c.startPt)) });
      for (const g of linesBetween(namesIn(c.exit, c.name), c.endPt, HUB[c.end].pt, 150)) segs.push({ kind: "exit", pts: pic(g) });
      h += `<li><span class="n" style="background:#667">↘</span><div class="st"><div class="sub" style="margin:0">After: ${esc(c.exit)}</div></div></li>`;
      if (c.end !== "MV") {
        const home = route(c.end, "MV", r.arrive + 12);
        let txt;
        if (!home) txt = `<span class="c red">no lift home after ${hm(r.arrive + 12)}</span>`;
        else {
          const ls = home.steps.filter((s) => s.e.type === "lift").map((s) => s.e.lift);
          const last = ls.length ? Math.min(...ls.map((l) => toMin(l.close))) : null;
          txt = (ls.length ? esc(ls.map((l) => l.name).join(" → ")) : "ski down") + (last ? ` <span class="c fast">by ${hm(last - 10)}</span>` : "");
        }
        h += `<li><span class="n" style="background:#667">⌂</span><div class="st"><div class="sub" style="margin:0">Home: ${txt}</div></div></li>`;
      }
    }
    h += `</ol>`;
    el.innerHTML = h;
    $("#chg").onclick = openPicker; $("#nmBtn").onclick = openPicker;
    $("#fromSel").onchange = (e) => { S.start = e.target.value || null; renderSheet(true); };
    const all = segs.flatMap((s) => s.pts).concat(marks.map((m) => m.q));
    if (S.pos && inResort(S.pos) && !S.start && all.length) { const me = g2p(S.pos[0], S.pos[1]); if (Math.hypot(me[0] - all[0][0], me[1] - all[0][1]) < 900) all.push(me); }
    const bbox = (pts) => [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
    ROUTE = { segs, marks, box: all.length ? bbox(all) : null };
    $$("#sheet li[data-i]").forEach((li) => (li.onclick = () => {
      const i = +li.dataset.i, k0 = segs[i] && segs[i].kind;
      const pts = []; for (let k = i; k < segs.length; k++) { const kk = segs[k].kind; if (k > i && !(kk === k0 || (k0 === "approach" && kk === "course"))) break; pts.push(...segs[k].pts); }
      if (!pts.length) return;
      setFollow(false); fitBox(bbox(pts));
    }));
    afterSheet();
    if (fit && ROUTE.box) { setFollow(false); fitBox(ROUTE.box); }
  }
  function afterSheet() { document.documentElement.style.setProperty("--sheet", sheetH() + "px"); clampView(); redraw(); }

  // ---------- boot ----------
  resize();
  centerOnPic(g2p(...HUB.MV.pt), W / 2200);
  renderSheet(true);
  startGPS(); pill();
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  window.__bs = { S, g2p, route, locate, D, get ROUTE() { return ROUTE; } }; // for testing
})();
