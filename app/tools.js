'use strict';
/* Gereedschappen. Elk gereedschap krijgt down/move/up met een punt in
   documentcoördinaten, en mag met overlay() hulplijnen tekenen. */

const TOOLS = {};
const rng = (k, label, min, max, value, unit = '') => ({ k, label, type: 'range', min, max, value, step: 1, unit });
const pick = (k, label, options, value) => ({ k, label, type: 'select', options, value: value ?? options[0][0] });
const chk = (k, label, value) => ({ k, label, type: 'check', value });
const btn = (label, run) => ({ type: 'button', label, run });

function tool(id, name, key, icon, opts, def) {
  S.opt[id] = {};
  for (const o of opts) if (o.k) S.opt[id][o.k] = o.value;
  TOOLS[id] = { id, name, key, icon, opts, cursor: 'crosshair', ...def };
}
const O = () => S.opt[S.tool];
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const rectOf = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
/* Shift: gelijke zijden */
function square(a, b, on) {
  if (!on) return b;
  const m = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  return { x: a.x + Math.sign(b.x - a.x || 1) * m, y: a.y + Math.sign(b.y - a.y || 1) * m };
}
function dashed(g, u, path) {
  g.lineWidth = u; g.strokeStyle = '#fff'; g.setLineDash([]); g.stroke(path);
  g.strokeStyle = '#000'; g.setLineDash([4 * u, 4 * u]); g.stroke(path); g.setLineDash([]);
}
function handle(g, u, p) {
  g.beginPath(); g.arc(p.x, p.y, 5 * u, 0, 7);
  g.fillStyle = '#fff'; g.fill(); g.lineWidth = 1.5 * u; g.strokeStyle = '#0aa2c0'; g.stroke();
}

/* ---------- Rangschikken: verplaatsen, schalen, draaien ---------- */
const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
let drag = null;
function rotHandle(l, u) {
  const t = layerPoint(l, 0, -Math.sign(l.sy)), d = { x: t.x - l.cx, y: t.y - l.cy }, n = Math.hypot(d.x, d.y) || 1;
  return { x: t.x + d.x / n * 26 * u, y: t.y + d.y / n * 26 * u };
}
/* Bovenste laag onder de muis. Naast exacte pixels telt ook het kader van
   kleinere lagen (en van de actieve laag), zodat klikken tussen letters raak is.
   exact: alleen echte pixels. */
function layerAt(p, exact) {
  const r = Math.max(1, Math.round(5 / S.zoom)), n = exact ? 1 : 2 * r + 1, o = exact ? 0 : r;
  const c = mk(n, n), g = ctxOf(c), page = S.doc.w * S.doc.h;
  for (let i = S.doc.layers.length - 1; i >= 0; i--) {
    const l = S.doc.layers[i];
    if (!l.visible) continue;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, n, n);
    g.translate(o - Math.floor(p.x), o - Math.floor(p.y)); drawLayer(g, l);
    const d = g.getImageData(0, 0, n, n).data;
    for (let k = 3; k < d.length; k += 4) if (d[k] > 8) return l;
    if (exact) continue;
    const b = layerBox(l);
    if (b && p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1 &&
      (l.id === S.doc.active || (b.x1 - b.x0) * (b.y1 - b.y0) < page / 2)) return l;
  }
  return null;
}
/* ---------- Snappen ---------- */
let guides = null; // {x, y}: lijnen die nu getoond worden
function snapLines(l) {
  const { w, h } = S.doc, x = [0, w / 2, w], y = [0, h / 2, h];
  for (const q of S.doc.layers) {
    if (q === l || !q.visible) continue;
    const b = layerBox(q); if (!b) continue;
    x.push(b.x0, (b.x0 + b.x1) / 2, b.x1); y.push(b.y0, (b.y0 + b.y1) / 2, b.y1);
  }
  return { x, y };
}
/* Dichtstbijzijnde lijn voor een van de waarden, binnen 8 schermpixels */
function nearest(lines, values) {
  let best = null;
  for (const at of lines) for (const v of values) {
    const d = at - v;
    if (Math.abs(d) <= 8 / S.zoom && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at };
  }
  return best;
}
const snapping = e => S.opt.move.snap && !e.ctrlKey; // Ctrl: even niet snappen
function snapMove(l, lines, e, lockX, lockY) {
  guides = null;
  if (!snapping(e)) return;
  const b = layerBox(l); if (!b) return;
  const sx = lockX ? null : nearest(lines.x, [b.x0, (b.x0 + b.x1) / 2, b.x1]), sy = lockY ? null : nearest(lines.y, [b.y0, (b.y0 + b.y1) / 2, b.y1]);
  // Ongeschaalde lagen blijven op hele pixels staan, anders worden ze wazig
  const r = l.sx === 1 && l.sy === 1 && !l.rot ? Math.round : v => v;
  if (sx) l.cx += r(sx.d);
  if (sy) l.cy += r(sy.d);
  guides = { x: sx && sx.at, y: sy && sy.at };
}
function snapPoint(p, lines, e, useX = true, useY = true) {
  guides = null;
  if (!snapping(e)) return { p };
  const sx = useX ? nearest(lines.x, [p.x]) : null, sy = useY ? nearest(lines.y, [p.y]) : null;
  guides = { x: sx && sx.at, y: sy && sy.at };
  return { p: { x: sx ? sx.at : p.x, y: sy ? sy.at : p.y }, sx, sy };
}
function drawGuides(g, u) {
  if (!guides) return;
  g.strokeStyle = '#ff3d9a'; g.lineWidth = 1.5 * u; g.beginPath();
  if (guides.x != null) { g.moveTo(guides.x, -1e5); g.lineTo(guides.x, 1e5); }
  if (guides.y != null) { g.moveTo(-1e5, guides.y); g.lineTo(1e5, guides.y); }
  g.stroke();
}
tool('move', 'Rangschikken', 'V', 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
  [chk('auto', 'Laag kiezen door te klikken', true), chk('box', 'Kader tonen', true), chk('snap', 'Snappen (Ctrl = even uit)', true)], {
    cursor: 'move',
    down(p, e) {
      const u = 1 / S.zoom; let l = activeLayer();
      if (l && l.visible && O().box) {
        if (dist(p, rotHandle(l, u)) < 10 * u) {
          drag = { kind: 'rot', l, rot: l.rot, a: Math.atan2(p.y - l.cy, p.x - l.cx) }; return;
        }
        for (const [hx, hy] of HANDLES) if (dist(p, layerPoint(l, hx, hy)) < 9 * u) {
          drag = { kind: 'scale', l, hx, hy, lines: snapLines(l), anchor: layerPoint(l, -hx, -hy), w0: l.canvas.width * l.sx, h0: l.canvas.height * l.sy };
          return;
        }
      }
      if (O().auto) { const hit = layerAt(p, e.altKey); if (hit) { S.doc.active = hit.id; l = hit; refresh(); } }
      if (l && l.visible) drag = { kind: 'move', l, p, lines: snapLines(l), cx: l.cx, cy: l.cy };
    },
    move(p, e) {
      if (!drag) return;
      const { l } = drag;
      // Klikken met een trillende hand is nog geen verplaatsing
      if (!drag.done && drag.kind === 'move' && dist(p, drag.p) * S.zoom < 3) return;
      drag.done = true;
      if (drag.kind === 'move') {
        let dx = Math.round(p.x - drag.p.x), dy = Math.round(p.y - drag.p.y);
        if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        l.cx = drag.cx + dx; l.cy = drag.cy + dy;
        snapMove(l, drag.lines, e, e.shiftKey && !dx, e.shiftKey && !dy);
      } else if (drag.kind === 'rot') {
        l.rot = drag.rot + Math.atan2(p.y - l.cy, p.x - l.cx) - drag.a;
        if (e.shiftKey) l.rot = Math.round(l.rot / (Math.PI / 12)) * Math.PI / 12;
      } else {
        const { hx, hy, anchor: a, w0, h0 } = drag, { c, s } = axes(l);
        guides = null;
        const sn = l.rot ? { p } : snapPoint(p, drag.lines, e, hx, hy);
        p = sn.p;
        const dx = p.x - a.x, dy = p.y - a.y;
        let w = hx ? (dx * c + dy * s) * hx : w0, h = hy ? (-dx * s + dy * c) * hy : h0;
        if (hx && hy && !e.shiftKey) { // hoeken houden verhouding vast, Shift is vrij
          const byW = !sn.sx === !sn.sy ? Math.abs(w / w0) > Math.abs(h / h0) : !!sn.sx;
          const k = byW ? w / w0 : h / h0;
          if (guides) { if (byW) guides.y = null; else guides.x = null; }
          w = w0 * k; h = h0 * k;
        }
        if (Math.abs(w) < 1) w = Math.sign(w0); if (Math.abs(h) < 1) h = Math.sign(h0);
        l.sx = w / l.canvas.width; l.sy = h / l.canvas.height;
        l.cx = a.x + (c * hx * w - s * hy * h) / 2;
        l.cy = a.y + (s * hx * w + c * hy * h) / 2;
      }
      render();
    },
    up() {
      if (drag && drag.done) commit({ move: 'Verplaatsen', rot: 'Draaien', scale: 'Schalen' }[drag.kind]);
      drag = null; guides = null; render(false);
    },
    overlay(g, u) {
      drawGuides(g, u);
      const l = activeLayer();
      if (!l || !l.visible || !S.opt.move.box) return;
      const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(h => layerPoint(l, ...h)), r = rotHandle(l, u);
      g.strokeStyle = '#0aa2c0'; g.lineWidth = 1.5 * u;
      g.beginPath(); c.forEach(p => g.lineTo(p.x, p.y)); g.closePath();
      const t = layerPoint(l, 0, -Math.sign(l.sy)); g.moveTo(t.x, t.y); g.lineTo(r.x, r.y); g.stroke();
      HANDLES.forEach(h => handle(g, u, layerPoint(l, ...h))); handle(g, u, r);
    },
  });

/* ---------- Vormgebaren: selectiekader, lasso, uitsnijden ---------- */
let gest = null; // {pts, kind}
function gestPath() {
  const p = new Path2D(), { pts, kind } = gest;
  if (kind === 'rect' || kind === 'ellipse') {
    const r = rectOf(pts[0], pts[1]);
    if (kind === 'rect') p.rect(Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h));
    else p.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, 7);
  } else { pts.forEach(q => p.lineTo(q.x, q.y)); p.closePath(); }
  return p;
}
function gestMask() {
  const c = mk(S.doc.w, S.doc.h); ctxOf(c).fill(gestPath()); return c;
}
function gestureTool(finish) {
  const end = e => {
    const g = gest;
    const small = g.pts.length < 2 || (g.kind === 'poly' || g.kind === 'free' ? g.pts.length < 3 : dist(g.pts[0], g.pts[1]) * S.zoom < 3);
    finish(small ? null : gestMask(), g.e || e);
    gest = null; render(false);
  };
  return {
    down(p, e) {
      const kind = O().kind;
      if (kind === 'poly') {
        if (!gest) gest = { kind, pts: [p, { ...p }], e };
        else if (gest.pts.length > 3 && dist(p, gest.pts[0]) * S.zoom < 9) { gest.pts.pop(); end(e); }
        else gest.pts.push({ ...p });
      } else gest = { kind, pts: kind === 'free' ? [p] : [p, p], e };
      render(false);
    },
    move(p, e) {
      if (!gest) return;
      if (gest.kind === 'free') gest.pts.push(p);
      else if (gest.kind === 'poly') gest.pts[gest.pts.length - 1] = p;
      else gest.pts[1] = square(gest.pts[0], p, e.shiftKey);
      render(false);
    },
    hover(p, e) { if (gest && gest.kind === 'poly') this.move(p, e); },
    up(p, e) { if (gest && gest.kind !== 'poly') end(e); },
    enter(e) { if (gest && gest.kind === 'poly') { gest.pts.pop(); end(e); } },
    cancel() { gest = null; render(false); },
    overlay(g, u) { if (gest) dashed(g, u, gestPath()); },
  };
}
const MODES = [['new', 'Nieuw'], ['add', 'Toevoegen'], ['sub', 'Aftrekken']];
const selMode = (o, e) => e.altKey ? 'sub' : e.shiftKey ? 'add' : o.mode;
function finishSelection(mask, e) {
  if (!mask) return deselect();
  const o = O();
  setSelection(blurMask(mask, o.feather), selMode(o, e)); commit('Selecteren');
}
tool('marquee', 'Kader selecteren', 'M', 'M4 8V4h4M11 4h2M16 4h4v4M20 11v2M20 16v4h-4M13 20h-2M8 20H4v-4M4 13v-2',
  [pick('kind', 'Vorm', [['rect', 'Rechthoek'], ['ellipse', 'Ellips']]), pick('mode', 'Modus', MODES), rng('feather', 'Verzachten', 0, 100, 0, 'px')],
  gestureTool(finishSelection));
tool('lasso', 'Lasso', 'L', 'M7 16c-3-1-4-3-4-5 0-4 4-7 9-7s9 3 9 7-4 6-9 6c-2 0-3 0-4-1M7 16a2 2 0 1 0 1 3c0 1-1 2-3 2',
  [pick('kind', 'Soort', [['free', 'Vrije hand'], ['poly', 'Veelhoek']]), pick('mode', 'Modus', MODES), rng('feather', 'Verzachten', 0, 100, 0, 'px')],
  gestureTool(finishSelection));

/* ---------- Toverstaf en vullen ---------- */
function flood(canvas, p, tol, contiguous) {
  const w = canvas.width, h = canvas.height, x = Math.floor(p.x), y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= w || y >= h) return null;
  const d = ctxOf(canvas).getImageData(0, 0, w, h).data, s = (y * w + x) * 4;
  const r = d[s], g = d[s + 1], b = d[s + 2], a = d[s + 3], t = tol * 2.55;
  const near = i => (i *= 4, Math.abs(d[i + 3] - a) <= t && (a === 0 && d[i + 3] === 0 ||
    Math.max(Math.abs(d[i] - r), Math.abs(d[i + 1] - g), Math.abs(d[i + 2] - b)) <= t));
  const out = mk(w, h), og = ctxOf(out), img = og.createImageData(w, h), m = new Uint32Array(img.data.buffer);
  if (contiguous) {
    const st = new Int32Array(w * h); let n = 0;
    const add = i => { if (!m[i] && near(i)) { m[i] = 0xff000000; st[n++] = i; } };
    add(y * w + x);
    while (n) {
      const i = st[--n], cx = i % w;
      if (cx) add(i - 1); if (cx < w - 1) add(i + 1);
      if (i >= w) add(i - w); if (i < w * (h - 1)) add(i + w);
    }
  } else for (let i = 0; i < m.length; i++) if (near(i)) m[i] = 0xff000000;
  og.putImageData(img, 0, 0);
  return out;
}
const sampleSrc = all => all ? composite(mk(1, 1)) : layerInDoc(activeLayer());
tool('wand', 'Toverstaf', 'W', 'M4 20L14 10M16 3v4M14 5h4M20 10v3M18.500 11.500h3M8 4v2M7 5h2',
  [rng('tol', 'Tolerantie', 0, 100, 12, '%'), chk('cont', 'Aaneengesloten', true), chk('all', 'Alle lagen', true), pick('mode', 'Modus', MODES)], {
    down(p, e) {
      const o = O(); if (!o.all && !needLayer()) return;
      const m = flood(sampleSrc(o.all), p, o.tol, o.cont);
      if (m) { setSelection(m, selMode(o, e)); commit('Toverstaf'); }
    },
  });

/* ---------- Bijsnijden ---------- */
const RATIOS = [['', 'Vrij'], ['orig', 'Origineel'], ['1:1', '1:1'], ['4:3', '4:3'], ['3:2', '3:2'], ['16:9', '16:9'], ['9:16', '9:16'], ['4:5', '4:5']];
function cropRatio() {
  const v = S.opt.crop.ratio;
  if (!v) return 0;
  if (v === 'orig') return S.doc.w / S.doc.h;
  const [a, b] = v.split(':'); return a / b;
}
function resetCrop() {
  const { w, h } = S.doc, r = cropRatio();
  let cw = w, ch = h;
  if (r) { if (w / h > r) cw = h * r; else ch = w / r; }
  S.crop = { x: (w - cw) / 2, y: (h - ch) / 2, w: cw, h: ch };
  render(false);
}
function applyCrop() {
  const c = S.crop; if (!c || c.w < 1 || c.h < 1) return;
  setCanvas(Math.round(c.x), Math.round(c.y), Math.round(c.w), Math.round(c.h), 'Bijsnijden');
  resetCrop();
}
const cropPt = (hx, hy) => ({ x: S.crop.x + S.crop.w * (hx + 1) / 2, y: S.crop.y + S.crop.h * (hy + 1) / 2 });
tool('crop', 'Bijsnijden', 'C', 'M7 2v15h15M2 7h15v15',
  [{ ...pick('ratio', 'Verhouding', RATIOS), changed: () => S.doc && resetCrop() }, btn('Toepassen', applyCrop), btn('Herstellen', () => resetCrop())], {
    down(p) {
      if (!S.crop) resetCrop();
      const c = S.crop, u = 1 / S.zoom;
      const h = HANDLES.find(q => dist(p, cropPt(...q)) < 11 * u);
      if (h) drag = { h, a: cropPt(-h[0], -h[1]), o: { ...c } };
      else if (p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h) drag = { p, o: { ...c } };
      else drag = { h: [1, 1], a: p, o: { ...c } };
    },
    move(p, e) {
      if (!drag) return;
      const c = S.crop, r = cropRatio();
      if (!drag.p && !r) p = snapPoint(p, { x: [0, S.doc.w / 2, S.doc.w], y: [0, S.doc.h / 2, S.doc.h] }, e, drag.h[0], drag.h[1]).p;
      if (drag.p) { c.x = drag.o.x + p.x - drag.p.x; c.y = drag.o.y + p.y - drag.p.y; return render(false); }
      const [hx, hy] = drag.h, a = drag.a;
      let w = hx ? p.x - a.x : drag.o.w, h = hy ? p.y - a.y : drag.o.h;
      if (r) { if (hx) h = Math.abs(w) / r * (hy ? Math.sign(h) || 1 : 1); else w = Math.abs(h) * r; }
      const x = hx ? a.x : drag.o.x, y = hy ? a.y : drag.o.y;
      S.crop = { x: Math.min(x, x + w), y: Math.min(y, y + h), w: Math.abs(w), h: Math.abs(h) };
      render(false);
    },
    up() { drag = null; guides = null; render(false); },
    enter: applyCrop, cancel() { resetCrop(); },
    overlay(g, u) {
      const c = S.crop; if (!c) return;
      g.fillStyle = 'rgba(0,0,0,.55)'; g.beginPath();
      g.rect(-1e5, -1e5, 2e5, 2e5); g.rect(c.x, c.y, c.w, c.h); g.fill('evenodd');
      g.strokeStyle = '#fff'; g.lineWidth = u; g.strokeRect(c.x, c.y, c.w, c.h);
      g.globalAlpha = .4; g.beginPath();
      for (const f of [1 / 3, 2 / 3]) {
        g.moveTo(c.x + c.w * f, c.y); g.lineTo(c.x + c.w * f, c.y + c.h);
        g.moveTo(c.x, c.y + c.h * f); g.lineTo(c.x + c.w, c.y + c.h * f);
      }
      g.stroke(); g.globalAlpha = 1;
      HANDLES.forEach(h => handle(g, u, cropPt(...h)));
      drawGuides(g, u);
    },
  });

tool('cutout', 'Uitsnijden', 'K', 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6M8.500 8L20 19M8.500 16L20 5',
  [pick('kind', 'Vorm', [['free', 'Lasso'], ['poly', 'Veelhoek'], ['rect', 'Rechthoek'], ['ellipse', 'Ellips']]),
    pick('act', 'Actie', [['keep', 'Binnenkant bewaren'], ['remove', 'Binnenkant weghalen']]), rng('feather', 'Verzachten', 0, 50, 0, 'px')],
  gestureTool(mask => {
    if (!mask) return;
    const o = O(); mask = blurMask(mask, o.feather);
    if (o.act === 'remove') return eraseMask(mask, 'Uitsnijden');
    const inv = mk(S.doc.w, S.doc.h), g = ctxOf(inv);
    g.fillRect(0, 0, inv.width, inv.height);
    g.globalCompositeOperation = 'destination-out'; g.drawImage(mask, 0, 0);
    eraseMask(inv, 'Uitsnijden');
  }));

/* ---------- Penseelmotor ---------- */
function brushCursor(g, u) {
  if (!S.mouse) return;
  g.lineWidth = u;
  for (const [c, e] of [['#fff', 0], ['#000', u]]) {
    g.strokeStyle = c; g.beginPath(); g.arc(S.mouse.x, S.mouse.y, Math.max(u, O().size / 2 + e), 0, 7); g.stroke();
  }
}
/* Loopt van a naar b met vaste tussenstap */
function walk(st, p, spacing, fn) {
  const d = dist(st.last, p), n = Math.floor(d / spacing);
  const a = st.last;
  for (let i = 1; i <= n; i++) {
    const q = { x: a.x + (p.x - a.x) * i * spacing / d, y: a.y + (p.y - a.y) * i * spacing / d };
    fn(q, st.last); st.last = q;
  }
}
function sprite(size, hard, color) {
  const n = Math.ceil(size) + 2, c = mk(n, n), g = ctxOf(c);
  const q = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, size / 2 + .5);
  q.addColorStop(0, color); q.addColorStop(clamp(hard / 100, 0, 1 - 1 / (size / 2 + 1)), color); q.addColorStop(1, color + '00');
  g.fillStyle = q; g.fillRect(0, 0, n, n);
  return c;
}
let st = null, lastEnd = null;
/* cfg: color(), erase, source(l) -> documentcanvas, offset(p), finish(st) */
function brushTool(cfg) {
  const stamp = (q, pr) => {
    const s = st.sprite.width * pr;
    st.g.drawImage(st.sprite, q.x - s / 2, q.y - s / 2, s, s);
  };
  const flush = () => {
    const l = st.l, t = st.tmp, g = ctxOf(t), D = S.doc;
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'copy'; g.drawImage(st.buf, 0, 0);
    if (st.src) { g.globalCompositeOperation = 'source-in'; g.drawImage(st.src, st.off.x, st.off.y); }
    if (D.sel) { g.globalCompositeOperation = 'destination-in'; g.drawImage(D.sel, 0, 0); }
    const q = ctxOf(l.canvas);
    q.globalCompositeOperation = 'copy'; q.globalAlpha = 1; q.drawImage(st.base, 0, 0);
    q.globalCompositeOperation = cfg.erase ? 'destination-out' : 'source-over';
    q.globalAlpha = (st.o.opacity ?? 100) / 100;
    q.drawImage(t, -st.o0.x, -st.o0.y);
    q.globalAlpha = 1;
    render();
  };
  return {
    brush: true, cursor: 'none', overlay: brushCursor,
    down(p, e) {
      if (cfg.before && cfg.before(p, e) === false) return;
      const l = needLayer(); if (!l) return;
      const o = O(), src = cfg.source ? cfg.source(l, o) : null, o0 = editable(l), buf = mk(S.doc.w, S.doc.h);
      st = { l, o, src, off: cfg.offset ? cfg.offset(p) : { x: 0, y: 0 }, o0, base: clone(l.canvas), buf, g: ctxOf(buf),
        tmp: mk(S.doc.w, S.doc.h), sprite: sprite(o.size, o.hard ?? 100, cfg.color ? cfg.color() : '#000000'), last: p };
      if (e.shiftKey && lastEnd) { st.last = lastEnd; this.move(p, e); } // Shift: rechte lijn
      else { stamp(p, this.pr(e)); flush(); }
    },
    pr: e => e.pointerType === 'pen' ? clamp(e.pressure, .05, 1) : 1,
    move(p, e) {
      if (!st) return;
      walk(st, p, Math.max(.5, st.o.size * .06), q => stamp(q, this.pr(e)));
      flush();
    },
    up() {
      if (!st) return;
      lastEnd = st.last;
      if (cfg.finish) cfg.finish(st);
      st = null; commit(TOOLS[S.tool].name);
    },
  };
}
const SIZE = (v = 40) => rng('size', 'Grootte', 1, 500, v, 'px');
const HARD = (v = 70) => rng('hard', 'Hardheid', 0, 100, v, '%');
const OPAC = (v = 100) => rng('opacity', 'Dekking', 1, 100, v, '%');

/* Gereedschappen die pixels onder de kwast vervormen: fn(src, dst, n, f, dx, dy, o) */
function regionTool(fn, init) {
  const at = (q, prev) => {
    const r = Math.ceil(st.o.size / 2), n = r * 2 + 1;
    const x = Math.round(q.x) - r - st.o0.x, y = Math.round(q.y) - r - st.o0.y;
    const g = st.cg, img = g.getImageData(x, y, n, n), src = img.data.slice();
    const f = (i, j) => { const d = Math.hypot(i - r, j - r) / (r + .5); return d >= 1 ? 0 : (1 - d * d) ** 2; };
    fn(src, img.data, n, f, q.x - prev.x, q.y - prev.y, st.o);
    g.putImageData(img, x, y);
  };
  return {
    brush: true, cursor: 'none', overlay: brushCursor,
    down(p) {
      const l = needLayer(); if (!l) return;
      const o0 = editable(l);
      // Rekent in het geheugen: veel sneller voor herhaald lezen
      const c = document.createElement('canvas'); c.width = l.canvas.width; c.height = l.canvas.height;
      const cg = c.getContext('2d', { willReadFrequently: true }); cg.drawImage(l.canvas, 0, 0);
      st = { l, o: O(), o0, base: l.canvas, last: p, cg, c };
      l.canvas = c;
      if (init) init(p);
      at(p, p); render();
    },
    move(p) { if (st) { walk(st, p, Math.max(1, st.o.size * .08), at); render(); } },
    up() {
      if (!st) return;
      st.l.canvas = clone(mixBySelection(st.base, st.c, st.o0));
      st = null; commit(TOOLS[S.tool].name);
    },
  };
}
/* Bilineair lezen */
function sampleAt(s, n, x, y, out) {
  x = clamp(x, 0, n - 1.001); y = clamp(y, 0, n - 1.001);
  const x0 = x | 0, y0 = y | 0, a = x - x0, b = y - y0, i = (y0 * n + x0) * 4, j = i + n * 4;
  for (let k = 0; k < 4; k++) out[k] = (s[i + k] * (1 - a) + s[i + 4 + k] * a) * (1 - b) + (s[j + k] * (1 - a) + s[j + 4 + k] * a) * b;
}
const each = (n, f, cb) => { for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const w = f(i, j); if (w > 0) cb(i, j, w, (j * n + i) * 4); } };

tool('liquify', 'Vervormen', 'Q', 'M3 8c3-4 6 4 9 0s6 4 9 0M3 15c3-4 6 4 9 0s6 4 9 0',
  [pick('kind', 'Soort', [['push', 'Duwen'], ['grow', 'Vergroten'], ['shrink', 'Verkleinen'], ['swirl', 'Draaien']]), SIZE(120), rng('str', 'Sterkte', 1, 100, 50, '%')],
  regionTool((s, d, n, f, dx, dy, o) => {
    const t = [0, 0, 0, 0], r = n / 2, k = o.str / 100;
    each(n, f, (i, j, w, q) => {
      let x = i, y = j;
      if (o.kind === 'push') { x -= dx * w * k * 1.6; y -= dy * w * k * 1.6; }
      else if (o.kind === 'swirl') { const a = -w * k * .15, c = Math.cos(a), z = Math.sin(a), u = i - r, v = j - r; x = r + u * c - v * z; y = r + u * z + v * c; }
      else { const z = 1 + (o.kind === 'grow' ? -1 : 1) * w * k * .1; x = r + (i - r) * z; y = r + (j - r) * z; }
      sampleAt(s, n, x, y, t); for (let c = 0; c < 4; c++) d[q + c] = t[c];
    });
  }));

/* Vlek wegwerken: vult het geschilderde gebied vanuit de rand op */
function healRegion(s) {
  const W = S.doc.w, H = S.doc.h, m = ctxOf(s.buf).getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let i = 3, p = 0; i < m.length; i += 4, p++) if (m[i]) {
    const x = p % W, y = (p / W) | 0;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < x0) return;
  x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2); x1 = Math.min(W - 1, x1 + 2); y1 = Math.min(H - 1, y1 + 2);
  const w = x1 - x0 + 1, h = y1 - y0 + 1, fill = mk(W, H), fg = ctxOf(fill);
  const img = ctxOf(s.base).getImageData(x0 - s.o0.x, y0 - s.o0.y, w, h), d = Float32Array.from(img.data);
  const hole = new Uint8Array(w * h); let todo = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[((y + y0) * W + x + x0) * 4 + 3]) { hole[y * w + x] = 1; todo.push(y * w + x); }
  const all = todo, nb = i => { const x = i % w, r = []; if (x) r.push(i - 1); if (x < w - 1) r.push(i + 1); if (i >= w) r.push(i - w); if (i < w * (h - 1)) r.push(i + w); return r; };
  while (todo.length) { // van buiten naar binnen
    const next = [], done = [];
    for (const i of todo) {
      const k = nb(i).filter(q => !hole[q]);
      if (!k.length) { next.push(i); continue; }
      for (let c = 0; c < 4; c++) { let v = 0; for (const q of k) v += d[q * 4 + c]; d[i * 4 + c] = v / k.length; }
      done.push(i);
    }
    if (!done.length) break;
    for (const i of done) hole[i] = 0;
    todo = next;
  }
  const loops = clamp(Math.round(4e6 / all.length), 10, 150);
  for (let n = 0; n < loops; n++) for (const i of all) { // gladstrijken
    const k = nb(i);
    for (let c = 0; c < 4; c++) { let v = 0; for (const q of k) v += d[q * 4 + c]; d[i * 4 + c] = v / k.length; }
  }
  for (const i of all) { const n = (Math.random() - .5) * 5; for (let c = 0; c < 3; c++) d[i * 4 + c] += n; }
  img.data.set(d); fg.putImageData(img, x0, y0);
  s.src = fill;
}
{
  const t = brushTool({ color: () => '#ff3b5c' });
  tool('heal', 'Vlek herstellen', 'J', 'M8 3h8v5h5v8h-5v5H8v-5H3V8h5zM12 9v6M9 12h6', [SIZE(30), HARD(60)], {
    ...t,
    up() {
      if (!st) return;
      healRegion(st);
      const g = ctxOf(st.tmp);
      g.globalCompositeOperation = 'copy'; g.drawImage(st.buf, 0, 0);
      if (st.src) { g.globalCompositeOperation = 'source-in'; g.drawImage(st.src, 0, 0); }
      if (S.doc.sel) { g.globalCompositeOperation = 'destination-in'; g.drawImage(S.doc.sel, 0, 0); }
      const q = ctxOf(st.l.canvas);
      q.globalCompositeOperation = 'copy'; q.globalAlpha = 1; q.drawImage(st.base, 0, 0);
      q.globalCompositeOperation = 'source-over'; q.drawImage(st.tmp, -st.o0.x, -st.o0.y);
      st = null; commit('Vlek herstellen');
    },
  });
}
let cloneSrc = null, cloneOff = null;
{
  const t = brushTool({
    before(p, e) {
      if (e.altKey) { cloneSrc = p; cloneOff = null; toast('Bronpunt gezet'); return false; }
      if (!cloneSrc) { toast('Alt+klik eerst op het punt dat je wilt kopiëren'); return false; }
      if (!cloneOff) cloneOff = { x: Math.round(p.x - cloneSrc.x), y: Math.round(p.y - cloneSrc.y) };
    },
    source: () => composite(mk(1, 1)), offset: () => cloneOff,
  });
  tool('clone', 'Kloonstempel', 'S', 'M9 14V9a3.500 3.500 0 1 1 6 0v5h4v4H5v-4zM5 21h14', [SIZE(60), HARD(50), OPAC()], {
    ...t,
    overlay(g, u) {
      brushCursor(g, u);
      const c = cloneOff && S.mouse ? { x: S.mouse.x - cloneOff.x, y: S.mouse.y - cloneOff.y } : cloneSrc;
      if (!c) return;
      g.strokeStyle = '#0aa2c0'; g.lineWidth = 2 * u; g.beginPath();
      g.moveTo(c.x - 8 * u, c.y); g.lineTo(c.x + 8 * u, c.y); g.moveTo(c.x, c.y - 8 * u); g.lineTo(c.x, c.y + 8 * u); g.stroke();
    },
  });
}
/* Kwast die een bewerkte versie van de laag onthult */
const processed = f => (l, o) => { const c = mk(S.doc.w, S.doc.h), g = ctxOf(c); f(g, layerInDoc(l), o); return c; };
{
  const reveal = brushTool({
    source: processed((g, c, o) => {
      if (o.kind === 'blur') { g.filter = 'blur(4px)'; g.drawImage(c, 0, 0); }
      else g.drawImage(FILTERS.sharpen.run(c, { a: 150, r: 1.5 }), 0, 0);
    }),
  });
  const smudge = regionTool((s, d, n, f, dx, dy, o) => {
    const t = [0, 0, 0, 0];
    each(n, f, (i, j, w, q) => { sampleAt(s, n, i - dx, j - dy, t); const k = Math.min(1, w * 1.5) * o.opacity / 100; for (let c = 0; c < 4; c++) d[q + c] = s[q + c] + (t[c] - s[q + c]) * k; });
  });
  const cur = () => S.opt.detail.kind === 'smudge' ? smudge : reveal;
  tool('detail', 'Detail', 'R', 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z',
    [pick('kind', 'Soort', [['blur', 'Vervagen'], ['sharpen', 'Verscherpen'], ['smudge', 'Uitsmeren']]), SIZE(60), HARD(30), OPAC(70)], {
      brush: true, cursor: 'none', overlay: brushCursor,
      down(p, e) { cur().down(p, e); }, move(p, e) { cur().move(p, e); }, up() { cur().up(); },
    });
}
tool('toning', 'Tonen', 'O', 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1',
  [pick('kind', 'Soort', [['light', 'Lichter'], ['dark', 'Donkerder'], ['sat', 'Meer kleur'], ['desat', 'Minder kleur']]), SIZE(80), HARD(20), OPAC(40)],
  brushTool({ source: processed((g, c, o) => {
    g.filter = { light: 'brightness(1.5)', dark: 'brightness(.55)', sat: 'saturate(2)', desat: 'saturate(0)' }[o.kind];
    g.drawImage(c, 0, 0);
  }) }));
tool('disperse', 'Verstrooien', 'D', 'M5 12h7M4 7h5M4 17h5M15 7h.01M19 5h.01M16 12h.01M20 11h.01M15 17h.01M19 19h.01',
  [SIZE(80), rng('str', 'Spreiding', 1, 100, 40, '%')],
  regionTool((s, d, n, f, dx, dy, o) => {
    const r = n * o.str / 200;
    each(n, f, (i, j, w, q) => {
      if (Math.random() > w * .35) return;
      const x = clamp(Math.round(i + (Math.random() - .5) * 2 * r), 0, n - 1), y = clamp(Math.round(j + (Math.random() - .5) * 2 * r), 0, n - 1), k = (y * n + x) * 4;
      for (let c = 0; c < 4; c++) d[q + c] = s[k + c];
    });
  }));
tool('pencil', 'Potlood', 'P', 'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4', [SIZE(3), OPAC()], brushTool({ color: () => S.fg }));
tool('brush', 'Penseel', 'B', 'M20 3c-5 2-9 6-11 10l2 2c4-2 8-6 9-12zM8 14c-3 0-4 2-4 4 0 1-1 2-2 2 4 2 9 1 9-3', [SIZE(40), HARD(), OPAC()], brushTool({ color: () => S.fg }));
tool('eraser', 'Gum', 'E', 'M8 20l-5-5L14 4l6 6-10 10zM8 10l6 6M8 20h13', [SIZE(40), HARD(), OPAC()], brushTool({ erase: true }));

tool('fill', 'Vullen', 'G', 'M5 12l7-7 7 7-7 7zM5 12h14M12 5L9 2M21 15c1 2 1.500 3 1.500 4a1.500 1.500 0 0 1-3 0c0-1 .5-2 1.500-4z',
  [rng('tol', 'Tolerantie', 0, 100, 12, '%'), OPAC(), chk('cont', 'Aaneengesloten', true), chk('all', 'Alle lagen', false)], {
    down(p) {
      const o = O(); if (!needLayer()) return;
      const m = flood(sampleSrc(o.all), p, o.tol, o.cont); if (!m) return;
      drawOnLayer('Vullen', g => {
        g.drawImage(m, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = S.fg; g.fillRect(0, 0, S.doc.w, S.doc.h);
      }, o.opacity / 100);
    },
  });
tool('gradient', 'Verloop', 'N', 'M3 5h18v14H3zM7 5v14M10 5v14M14 5v14',
  [pick('kind', 'Soort', [['linear', 'Lineair'], ['radial', 'Radiaal']]), pick('to', 'Kleuren', [['bg', 'Voorgrond naar achtergrond'], ['none', 'Voorgrond naar transparant']]), OPAC()], {
    down(p) { drag = { a: p, b: p }; },
    move(p, e) {
      if (!drag) return;
      if (e.shiftKey) { const a = Math.round(Math.atan2(p.y - drag.a.y, p.x - drag.a.x) / (Math.PI / 4)) * Math.PI / 4, d = dist(p, drag.a); p = { x: drag.a.x + Math.cos(a) * d, y: drag.a.y + Math.sin(a) * d }; }
      drag.b = p; render(false);
    },
    up() {
      const { a, b } = drag || {}; drag = null;
      if (!a || dist(a, b) < 1) return render(false);
      const o = O();
      drawOnLayer('Verloop', g => {
        const q = o.kind === 'linear' ? g.createLinearGradient(a.x, a.y, b.x, b.y) : g.createRadialGradient(a.x, a.y, 0, a.x, a.y, dist(a, b));
        q.addColorStop(0, S.fg); q.addColorStop(1, o.to === 'bg' ? S.bg : S.fg + '00');
        g.fillStyle = q; g.fillRect(0, 0, S.doc.w, S.doc.h);
      }, o.opacity / 100);
    },
    overlay(g, u) {
      if (!drag) return;
      const p = new Path2D(); p.moveTo(drag.a.x, drag.a.y); p.lineTo(drag.b.x, drag.b.y);
      dashed(g, u, p); handle(g, u, drag.a); handle(g, u, drag.b);
    },
  });
tool('replace', 'Kleur vervangen', 'Y', 'M4 9a8 8 0 0 1 14-3l2 2M20 3v5h-5M20 15a8 8 0 0 1-14 3l-2-2M4 21v-5h5',
  [SIZE(60), rng('tol', 'Tolerantie', 1, 100, 25, '%')],
  regionTool((s, d, n, f, dx, dy, o) => {
    const c = [1, 3, 5].map(i => parseInt(S.fg.slice(i, i + 2), 16)), cy = lum(...c), r = st.ref;
    each(n, f, (i, j, w, q) => {
      const e = Math.max(Math.abs(s[q] - r[0]), Math.abs(s[q + 1] - r[1]), Math.abs(s[q + 2] - r[2])) / 2.55;
      if (e > o.tol) return;
      const y = lum(s[q], s[q + 1], s[q + 2]), k = Math.min(1, w * 2);
      for (let z = 0; z < 3; z++) d[q + z] = s[q + z] + (c[z] + y - cy - s[q + z]) * k;
    });
  }, p => { st.ref = st.cg.getImageData(Math.floor(p.x) - st.o0.x, Math.floor(p.y) - st.o0.y, 1, 1).data; }));

/* ---------- Vormen ---------- */
function shapePath(a, b, o) {
  const p = new Path2D(), r = rectOf(a, b);
  if (o.kind === 'line') { p.moveTo(a.x, a.y); p.lineTo(b.x, b.y); }
  else if (o.kind === 'ellipse') p.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, 7);
  else if (o.kind === 'rect') p.roundRect(r.x, r.y, r.w, r.h, Math.min(o.radius, r.w / 2, r.h / 2));
  else {
    const n = o.kind === 'tri' ? 3 : 10;
    const pts = [...Array(n)].map((_, i) => {
      const k = n === 10 && i % 2 ? .4 : 1, t = -Math.PI / 2 + i * 2 * Math.PI / n;
      return n === 3 ? [[.5, 0], [1, 1], [0, 1]][i] : [.5 + Math.cos(t) * k / 2, .5 + Math.sin(t) * k / 2];
    });
    pts.forEach(q => p.lineTo(r.x + q[0] * r.w, r.y + q[1] * r.h)); p.closePath();
  }
  return p;
}
function drawShape(g, a, b, o) {
  const p = shapePath(a, b, o), line = o.kind === 'line';
  if (!line && o.style !== 'stroke') { g.fillStyle = S.fg; g.fill(p); }
  if (line || o.style !== 'fill') {
    g.strokeStyle = o.style === 'both' && !line ? S.bg : S.fg;
    g.lineWidth = Math.max(1, o.width); g.lineCap = 'round'; g.lineJoin = 'round'; g.stroke(p);
  }
}
tool('shape', 'Vorm', 'U', 'M3 3h11v11H3zM15 9a6 6 0 1 1-6 6',
  [pick('kind', 'Vorm', [['rect', 'Rechthoek'], ['ellipse', 'Ellips'], ['tri', 'Driehoek'], ['star', 'Ster'], ['line', 'Lijn']]),
    pick('style', 'Stijl', [['fill', 'Gevuld'], ['stroke', 'Omlijnd'], ['both', 'Vulling en rand']]), rng('width', 'Lijndikte', 1, 100, 6, 'px'), rng('radius', 'Hoekstraal', 0, 200, 0, 'px')], {
    down(p) { drag = { a: p, b: p }; },
    move(p, e) { if (drag) { drag.b = square(drag.a, p, e.shiftKey); render(false); } },
    up() {
      const { a, b } = drag || {}; drag = null;
      if (!a || dist(a, b) < 2) return render(false);
      const o = O(), r = rectOf(a, b), m = Math.ceil(o.width / 2) + 2, x = Math.floor(r.x) - m, y = Math.floor(r.y) - m;
      const c = mk(Math.ceil(r.w) + 2 * m + 1, Math.ceil(r.h) + 2 * m + 1), g = ctxOf(c);
      g.translate(-x, -y); drawShape(g, a, b, o);
      addLayer(newLayer('Vorm', c, x, y)); commit('Vorm');
    },
    overlay(g) { if (drag) drawShape(g, drag.a, drag.b, O()); },
  });

/* ---------- Tekst ---------- */
function renderText(t) {
  const g0 = ctxOf(mk(1, 1)), font = `${t.italic ? 'italic ' : ''}${t.bold ? 'bold ' : ''}${t.size}px "${t.font}"`;
  g0.font = font;
  const lines = t.text.split('\n'), lh = t.size * 1.2, pad = Math.ceil(t.size * .25);
  const w = Math.max(...lines.map(s => g0.measureText(s).width), 4);
  const c = mk(Math.ceil(w) + pad * 2, Math.ceil(lh * lines.length) + pad * 2), g = ctxOf(c);
  g.font = font; g.fillStyle = t.color; g.textAlign = t.align; g.textBaseline = 'middle';
  const x = { left: pad, center: c.width / 2, right: c.width - pad }[t.align];
  lines.forEach((s, i) => g.fillText(s, x, pad + lh * (i + .5)));
  return c;
}
/* Past de actieve tekstlaag aan en houdt het ankerpunt op zijn plek */
function updateText(change) {
  const l = activeLayer(); if (!l || !l.text) return false;
  const t = { ...l.text, ...change }, h = { left: -1, center: 0, right: 1 }[t.align];
  const a = layerPoint(l, h, -1);
  l.text = t; l.canvas = renderText(t);
  const b = layerPoint(l, h, -1);
  l.cx += a.x - b.x; l.cy += a.y - b.y;
  if (change.text !== undefined) l.name = t.text.split('\n')[0].slice(0, 24) || 'Tekst';
  render(); return true;
}
const FONTS = ['Arial', 'Arial Black', 'Bahnschrift', 'Calibri', 'Cambria', 'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel', 'Courier New', 'Franklin Gothic Medium',
  'Gabriola', 'Georgia', 'Impact', 'Segoe Print', 'Segoe Script', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'].map(f => [f, f]);
const textOpt = (o, k = o.k) => ({ ...o, changed: v => { if (updateText({ [k]: v })) S.textDirty = true; }, done: () => { if (S.textDirty) { S.textDirty = false; commit('Tekst aanpassen'); } } });
tool('text', 'Tekst', 'T', 'M5 7V4h14v3M12 4v16M9 20h6',
  [textOpt(pick('font', 'Lettertype', FONTS, 'Segoe UI')), textOpt(rng('size', 'Grootte', 6, 600, 64, 'px')), textOpt(chk('bold', 'Vet', false)), textOpt(chk('italic', 'Cursief', false)),
    textOpt(pick('align', 'Uitlijning', [['left', 'Links'], ['center', 'Midden'], ['right', 'Rechts']]))], {
    cursor: 'text',
    down(p) {
      const hit = layerAt(p);
      if (hit && hit.text) { S.doc.active = hit.id; Object.assign(S.opt.text, hit.text); drag = { l: hit, p, cx: hit.cx, cy: hit.cy, lines: snapLines(hit) }; refresh(); buildOptions(); return; }
      const t = { ...S.opt.text, text: 'Tekst', color: S.fg }, c = renderText(t);
      addLayer(newLayer('Tekst', c, Math.round(p.x - t.size * .25), Math.round(p.y - c.height / 2), { text: t }));
      commit('Tekst'); drag = { fresh: true };
    },
    move(p, e) { if (drag && drag.l && (drag.done || dist(p, drag.p) * S.zoom >= 3)) { drag.l.cx = drag.cx + Math.round(p.x - drag.p.x); drag.l.cy = drag.cy + Math.round(p.y - drag.p.y); snapMove(drag.l, drag.lines, e); drag.done = true; render(); } },
    up() { const d = drag; drag = null; guides = null; if (d && d.done) commit('Verplaatsen'); if (d) { const a = $('#textarea'); a.focus(); a.select(); } },
    overlay(g, u) {
      drawGuides(g, u);
      const l = activeLayer(); if (!l || !l.text) return;
      const p = new Path2D(); [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(h => { const q = layerPoint(l, ...h); p.lineTo(q.x, q.y); }); p.closePath(); dashed(g, u, p);
    },
  });

/* ---------- Kleur kiezen, hand, zoom ---------- */
function pickColor(p, e) {
  const x = Math.floor(p.x), y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= S.doc.w || y >= S.doc.h) return;
  const d = ctxOf(comp).getImageData(x, y, 1, 1).data;
  if (!d[3]) return;
  setColor(e.altKey ? 'bg' : 'fg', '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join(''));
}
tool('picker', 'Kleur kiezen', 'I', 'M14 6l4 4M12 8l4 4-8 8H4v-4zM15 5l2-2a2.100 2.100 0 0 1 4 4l-2 2', [], { down: pickColor, move: pickColor });
tool('hand', 'Hand', 'H', 'M8 12V5.500a1.500 1.500 0 0 1 3 0V11V4.500a1.500 1.500 0 0 1 3 0V11V6.500a1.500 1.500 0 0 1 3 0V14c0 4-2 7-6 7-3 0-4-1-7-6-1-2 1-3 2-2l2 2', [], { cursor: 'grab', pan: true });
tool('zoom', 'Zoom', 'Z', 'M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l6 6M7.500 10h5M10 7.500v5',
  [btn('Passend', () => fitView()), btn('100%', () => zoomCenter(1))], {
    cursor: 'zoom-in',
    down(p, e) { zoomAt(S.zoom * (e.altKey ? 1 / 1.5 : 1.5), p.x * S.zoom + S.px, p.y * S.zoom + S.py); },
  });
