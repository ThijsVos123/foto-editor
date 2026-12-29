'use strict';
/* Kern: document, lagen, selectie, geschiedenis en weergave.
   Regel: een canvas dat in de geschiedenis staat wordt nooit meer aangepast.
   Wie pixels wijzigt, maakt eerst een kopie (zie editable). */

const $ = s => document.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function mk(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}
function ctxOf(c) {
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  return g;
}
function clone(c) {
  const n = mk(c.width, c.height);
  ctxOf(n).drawImage(c, 0, 0);
  return n;
}

const S = {
  doc: null,             // {name, w, h, layers[], active, sel}
  zoom: 1, px: 0, py: 0, // scherm = doc * zoom + p
  tool: 'move', fg: '#1f6feb', bg: '#ffffff',
  opt: {},               // opties per gereedschap
  hist: [], hi: -1, dirty: false,
  busy: false,           // dialoog open: gereedschap geblokkeerd
  crop: null, mouse: null,
};

/* ---------- Lagen ---------- */
let layerId = 1;
function newLayer(name, canvas, x = 0, y = 0, extra = {}) {
  return {
    id: layerId++, name, canvas,
    cx: x + canvas.width / 2, cy: y + canvas.height / 2, sx: 1, sy: 1, rot: 0,
    visible: true, opacity: 1, blend: 'source-over', text: null, ...extra,
  };
}
const activeLayer = () => S.doc && S.doc.layers.find(l => l.id === S.doc.active);
const layerIndex = () => S.doc.layers.findIndex(l => l.id === S.doc.active);
function addLayer(l) {
  S.doc.layers.splice(layerIndex() + 1, 0, l);
  S.doc.active = l.id;
  return l;
}
function axes(l) {
  let c = Math.cos(l.rot), s = Math.sin(l.rot);
  if (Math.abs(c) < 1e-9) c = 0;
  if (Math.abs(s) < 1e-9) s = 0;
  return { c, s };
}
function drawLayer(g, l) {
  const { c, s } = axes(l);
  g.save();
  g.transform(c * l.sx, s * l.sx, -s * l.sy, c * l.sy, l.cx, l.cy);
  g.drawImage(l.canvas, -l.canvas.width / 2, -l.canvas.height / 2);
  g.restore();
}
/* Punt op de rand van een laag; hx, hy in -1..1 */
function layerPoint(l, hx, hy) {
  const { c, s } = axes(l);
  const a = hx * l.canvas.width * l.sx / 2, b = hy * l.canvas.height * l.sy / 2;
  return { x: l.cx + c * a - s * b, y: l.cy + s * a + c * b };
}
/* Maakt een laag klaar om op te tekenen: verse kopie, zonder transformatie,
   minstens zo groot als het document. Geeft de linkerbovenhoek terug. */
function editable(l) {
  const d = S.doc;
  const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => layerPoint(l, a, b));
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const x0 = Math.max(-d.w, Math.min(0, Math.floor(Math.min(...xs) + 1e-6)));
  const y0 = Math.max(-d.h, Math.min(0, Math.floor(Math.min(...ys) + 1e-6)));
  const x1 = Math.min(2 * d.w, Math.max(d.w, Math.ceil(Math.max(...xs) - 1e-6)));
  const y1 = Math.min(2 * d.h, Math.max(d.h, Math.ceil(Math.max(...ys) - 1e-6)));
  const c = mk(x1 - x0, y1 - y0), g = ctxOf(c);
  g.translate(-x0, -y0);
  drawLayer(g, l);
  Object.assign(l, {
    canvas: c, cx: x0 + c.width / 2, cy: y0 + c.height / 2, sx: 1, sy: 1, rot: 0, text: null,
  });
  return { x: x0, y: y0 };
}
/* Kader om de zichtbare pixels van een canvas, null als het leeg is */
const boxes = new WeakMap();
function contentBox(c) {
  if (boxes.has(c)) return boxes.get(c);
  const w = c.width, h = c.height, d = ctxOf(c).getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0, i = 3; y < h; y++) for (let x = 0; x < w; x++, i += 4) if (d[i] > 8) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y;
  }
  const b = x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
  boxes.set(c, b);
  return b;
}
/* Datzelfde kader in documentcoördinaten */
function layerBox(l) {
  const b = contentBox(l.canvas); if (!b) return null;
  const w = l.canvas.width, h = l.canvas.height;
  const p = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([x, y]) => layerPoint(l, x / w * 2 - 1, y / h * 2 - 1));
  const xs = p.map(q => q.x), ys = p.map(q => q.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
function needLayer() {
  const l = activeLayer();
  if (!l) { toast('Kies eerst een laag'); return null; }
  if (!l.visible) { toast('Deze laag is verborgen'); return null; }
  return l;
}

/* ---------- Samenstellen ---------- */
function composite(c) {
  const d = S.doc;
  if (c.width !== d.w || c.height !== d.h) { c.width = d.w; c.height = d.h; }
  const g = ctxOf(c);
  g.clearRect(0, 0, d.w, d.h);
  for (const l of d.layers) {
    if (!l.visible) continue;
    g.globalAlpha = l.opacity;
    g.globalCompositeOperation = l.blend;
    drawLayer(g, l);
  }
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  return c;
}
function layerInDoc(l) {
  const c = mk(S.doc.w, S.doc.h);
  drawLayer(ctxOf(c), l);
  return c;
}

/* ---------- Selectie (alfamasker op documentformaat) ---------- */
let ants = null;
function buildAnts(mask) {
  const w = mask.width, h = mask.height;
  const d = ctxOf(mask).getImageData(0, 0, w, h).data;
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && d[(y * w + x) * 4 + 3] > 127;
  const p = new Path2D();
  let any = false;
  for (let y = 0; y <= h; y++) {
    let start = -1;
    for (let x = 0; x <= w; x++) {
      const e = x < w && on(x, y - 1) !== on(x, y);
      if (e && start < 0) start = x;
      if (!e && start >= 0) { p.moveTo(start, y); p.lineTo(x, y); start = -1; any = true; }
    }
  }
  for (let x = 0; x <= w; x++) {
    let start = -1;
    for (let y = 0; y <= h; y++) {
      const e = y < h && on(x - 1, y) !== on(x, y);
      if (e && start < 0) start = y;
      if (!e && start >= 0) { p.moveTo(x, start); p.lineTo(x, y); start = -1; }
    }
  }
  return any ? p : null;
}
function setSelection(mask, mode = 'new') {
  const old = S.doc.sel;
  if (mask && old && mode !== 'new') {
    const c = clone(old), g = ctxOf(c);
    g.globalCompositeOperation = mode === 'add' ? 'source-over' : 'destination-out';
    g.drawImage(mask, 0, 0);
    mask = c;
  } else if (mode === 'sub') mask = old;
  ants = mask ? buildAnts(mask) : null;
  S.doc.sel = ants ? mask : null;
}
function selectAll() {
  const c = mk(S.doc.w, S.doc.h);
  ctxOf(c).fillRect(0, 0, c.width, c.height);
  setSelection(c); commit('Alles selecteren');
}
function deselect() {
  if (!S.doc.sel) return;
  setSelection(null); commit('Deselecteren');
}
function invertSelection() {
  const c = mk(S.doc.w, S.doc.h), g = ctxOf(c);
  g.fillRect(0, 0, c.width, c.height);
  if (S.doc.sel) { g.globalCompositeOperation = 'destination-out'; g.drawImage(S.doc.sel, 0, 0); }
  setSelection(c); commit('Selectie omkeren');
}
function blurMask(mask, r) {
  if (!r) return mask;
  const c = mk(mask.width, mask.height), g = ctxOf(c);
  g.filter = `blur(${r}px)`;
  g.drawImage(mask, 0, 0);
  return c;
}

/* ---------- Geschiedenis ---------- */
const MAX_STEPS = 60, MAX_PIXELS = 250e6; // ongeveer 1 GB
function setDirty(v) { S.dirty = v; if (window.api) api.dirty(v); }
function commit(label) {
  const d = S.doc;
  S.hist.length = S.hi + 1;
  S.hist.push({ label, state: { ...d, layers: d.layers.map(l => ({ ...l })) } });
  const used = () => {
    const set = new Set();
    for (const h of S.hist) {
      for (const l of h.state.layers) set.add(l.canvas);
      if (h.state.sel) set.add(h.state.sel);
    }
    let n = 0;
    for (const c of set) n += c.width * c.height;
    return n;
  };
  while (S.hist.length > 2 && (S.hist.length > MAX_STEPS || used() > MAX_PIXELS)) S.hist.shift();
  S.hi = S.hist.length - 1;
  setDirty(true);
  refresh();
}
function restore(i) {
  if (!S.hist[i]) return;
  const sizeWas = S.doc.w + 'x' + S.doc.h;
  S.hi = i;
  const st = S.hist[i].state;
  if (S.doc.sel !== st.sel) ants = st.sel ? buildAnts(st.sel) : null;
  S.doc = { ...st, layers: st.layers.map(l => ({ ...l })) };
  if (S.crop) resetCrop();
  refresh();
  if (sizeWas !== S.doc.w + 'x' + S.doc.h) fitView();
}
const undo = () => restore(S.hi - 1);
const redo = () => restore(S.hi + 1);

function setDoc(doc, label) {
  S.doc = doc; S.hist = []; S.hi = -1; ants = null; S.crop = null;
  $('#start').hidden = true;
  commit(label);
  setDirty(false);
  if (S.tool === 'crop') resetCrop();
  fitView();
}

/* ---------- Weergave ---------- */
const view = $('#view');
const comp = mk(1, 1);
let compDirty = true, raf = 0, checker = null;

function render(pixels = true) {
  if (pixels) compDirty = true;
  if (!raf) raf = requestAnimationFrame(paintView);
}
const stageRect = () => $('#stage').getBoundingClientRect();
function resizeView() {
  const r = stageRect(), k = devicePixelRatio || 1;
  view.width = Math.round(r.width * k);
  view.height = Math.round(r.height * k);
  render(false);
}
function paintView() {
  raf = 0;
  const g = view.getContext('2d'), k = devicePixelRatio || 1, d = S.doc;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, view.width, view.height);
  if (!d) return;
  if (compDirty) { composite(comp); compDirty = false; }
  if (!checker) {
    const t = mk(16, 16), q = ctxOf(t);
    q.fillStyle = '#fff'; q.fillRect(0, 0, 16, 16);
    q.fillStyle = '#d5d8dc'; q.fillRect(0, 0, 8, 8); q.fillRect(8, 8, 8, 8);
    checker = g.createPattern(t, 'repeat');
  }
  g.setTransform(k, 0, 0, k, S.px * k, S.py * k);
  g.fillStyle = checker;
  g.fillRect(0, 0, d.w * S.zoom, d.h * S.zoom);
  g.imageSmoothingEnabled = S.zoom < 2;
  g.imageSmoothingQuality = 'high';
  g.drawImage(comp, 0, 0, d.w * S.zoom, d.h * S.zoom);

  // Hulplijnen, in documentcoördinaten
  g.scale(S.zoom, S.zoom);
  const u = 1 / S.zoom;
  if (ants) {
    g.lineWidth = u;
    g.strokeStyle = '#fff'; g.stroke(ants);
    g.strokeStyle = '#000'; g.setLineDash([5 * u, 5 * u]);
    g.lineDashOffset = -(performance.now() / 60 % 10) * u;
    g.stroke(ants); g.setLineDash([]);
  }
  const t = TOOLS[S.tool];
  if (t.overlay && !S.busy) { g.save(); t.overlay(g, u); g.restore(); }
  paintNavigator();
}
setInterval(() => { if (ants && !document.hidden) render(false); }, 90);

function zoomAt(z, sx, sy) {
  z = clamp(z, 0.02, 40);
  S.px = sx - (sx - S.px) * z / S.zoom;
  S.py = sy - (sy - S.py) * z / S.zoom;
  S.zoom = z;
  render(false); showStatus();
}
function zoomCenter(z) {
  const r = stageRect();
  zoomAt(z, r.width / 2, r.height / 2);
}
function fitView() {
  if (!S.doc) return;
  const r = stageRect();
  S.zoom = clamp(Math.min((r.width - 60) / S.doc.w, (r.height - 60) / S.doc.h), 0.02, 4);
  S.px = (r.width - S.doc.w * S.zoom) / 2;
  S.py = (r.height - S.doc.h * S.zoom) / 2;
  render(false); showStatus();
}

/* ---------- Pagina ---------- */
function resizeImage(w, h) {
  const d = S.doc, fx = w / d.w, fy = h / d.h;
  for (const l of d.layers) {
    if (l.rot && Math.abs(fx - fy) > 1e-3) editable(l);
    l.cx *= fx; l.cy *= fy; l.sx *= fx; l.sy *= fy;
  }
  d.w = w; d.h = h; setSelection(null);
  commit('Paginaformaat'); fitView();
}
function setCanvas(x, y, w, h, label) {
  const d = S.doc;
  for (const l of d.layers) { l.cx -= x; l.cy -= y; }
  d.w = Math.max(1, w); d.h = Math.max(1, h); setSelection(null);
  commit(label); fitView();
}
function rotateDoc(dir) {
  const d = S.doc;
  for (const l of d.layers) {
    const { cx, cy } = l;
    if (dir > 0) { l.cx = d.h - cy; l.cy = cx; } else { l.cx = cy; l.cy = d.w - cx; }
    l.rot += dir * Math.PI / 2;
  }
  [d.w, d.h] = [d.h, d.w]; setSelection(null);
  commit('Pagina draaien'); fitView();
}
function flipLayer(l, horizontal) {
  if (horizontal) l.sx = -l.sx; else l.sy = -l.sy;
  l.rot = -l.rot;
}
function flipDoc(horizontal) {
  for (const l of S.doc.layers) {
    flipLayer(l, horizontal);
    if (horizontal) l.cx = S.doc.w - l.cx; else l.cy = S.doc.h - l.cy;
  }
  setSelection(null); commit('Pagina spiegelen');
}

/* ---------- Laagbewerkingen ---------- */
function layerAdd() {
  addLayer(newLayer('Laag ' + (S.doc.layers.length + 1), mk(S.doc.w, S.doc.h)));
  commit('Nieuwe laag');
}
function layerDuplicate() {
  const l = activeLayer(); if (!l) return;
  addLayer({ ...l, id: layerId++, name: l.name + ' kopie' });
  commit('Laag dupliceren');
}
function layerDelete() {
  const d = S.doc, i = layerIndex();
  if (i < 0) return;
  d.layers.splice(i, 1);
  if (!d.layers.length) d.layers.push(newLayer('Laag 1', mk(d.w, d.h))); // er is altijd minstens één laag
  d.active = d.layers[Math.max(0, i - 1)].id;
  commit('Laag verwijderen');
}
function layerMove(id, to) {
  const a = S.doc.layers, from = a.findIndex(l => l.id === id);
  to = clamp(to, 0, a.length - 1);
  if (from < 0 || from === to) return;
  a.splice(to, 0, a.splice(from, 1)[0]);
  commit('Laagvolgorde');
}
function layerMergeDown() {
  const d = S.doc, i = layerIndex();
  if (i < 1) return toast('Er is geen laag onder deze laag');
  const top = d.layers[i], low = d.layers[i - 1];
  const o = editable(low), g = ctxOf(low.canvas);
  if (low.opacity < 1) { // dekking inbakken, anders krijgt de bovenste laag die ook
    const c = mk(low.canvas.width, low.canvas.height), q = ctxOf(c);
    q.globalAlpha = low.opacity; q.drawImage(low.canvas, 0, 0);
    g.clearRect(0, 0, c.width, c.height); g.drawImage(c, 0, 0);
    low.opacity = 1;
  }
  if (top.visible) {
    g.globalAlpha = top.opacity; g.globalCompositeOperation = top.blend;
    g.translate(-o.x, -o.y); drawLayer(g, top);
  }
  d.layers.splice(i, 1); d.active = low.id;
  commit('Laag samenvoegen');
}
function flatten() {
  const l = newLayer('Achtergrond', composite(mk(1, 1)));
  S.doc.layers = [l]; S.doc.active = l.id;
  commit('Alle lagen samenvoegen');
}
/* Inhoud van de actieve laag binnen de selectie, bijgesneden */
function grabSelection() {
  const l = needLayer(); if (!l) return null;
  const c = layerInDoc(l), g = ctxOf(c);
  if (S.doc.sel) { g.globalCompositeOperation = 'destination-in'; g.drawImage(S.doc.sel, 0, 0); }
  const { width: w, height: h } = c, px = g.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0, i = 3; y < h; y++) for (let x = 0; x < w; x++, i += 4) if (px[i]) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) { toast('Hier staan geen pixels op deze laag'); return null; }
  const out = mk(x1 - x0 + 1, y1 - y0 + 1);
  ctxOf(out).drawImage(c, -x0, -y0);
  return { canvas: out, x: x0, y: y0 };
}
function layerFromSelection() {
  const r = grabSelection(); if (!r) return;
  addLayer(newLayer('Uitsnede', r.canvas, r.x, r.y));
  setSelection(null); commit('Selectie naar nieuwe laag');
}
/* Wist het masker (of de selectie, of alles) uit de actieve laag */
function eraseMask(mask, label) {
  const l = needLayer(); if (!l) return;
  const o = editable(l), g = ctxOf(l.canvas);
  g.globalCompositeOperation = 'destination-out';
  if (mask) g.drawImage(mask, -o.x, -o.y);
  else g.fillRect(0, 0, l.canvas.width, l.canvas.height);
  commit(label);
}
/* Tekent via fn op een documentgrote buffer, beperkt tot de selectie */
function drawOnLayer(label, fn, alpha = 1) {
  const l = needLayer(); if (!l) return;
  const buf = mk(S.doc.w, S.doc.h), b = ctxOf(buf);
  fn(b);
  if (S.doc.sel) { b.globalCompositeOperation = 'destination-in'; b.drawImage(S.doc.sel, 0, 0); }
  const o = editable(l), g = ctxOf(l.canvas);
  g.globalAlpha = alpha; g.drawImage(buf, -o.x, -o.y);
  commit(label);
}
/* base buiten de selectie, out erbinnen */
function mixBySelection(base, out, off) {
  const sel = S.doc.sel;
  if (!sel) return out;
  const r = clone(base), g = ctxOf(r), t = clone(out), q = ctxOf(t);
  g.globalCompositeOperation = 'destination-out'; g.drawImage(sel, -off.x, -off.y);
  q.globalCompositeOperation = 'destination-in'; q.drawImage(sel, -off.x, -off.y);
  g.globalCompositeOperation = 'lighter'; g.drawImage(t, 0, 0);
  return r;
}
