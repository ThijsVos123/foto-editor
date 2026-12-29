'use strict';
/* Aanpassingen en filters. run(canvas, waarden) geeft een nieuw canvas terug. */

function pixels(fn) {
  return (base, v) => {
    const c = clone(base), g = ctxOf(c);
    const img = g.getImageData(0, 0, c.width, c.height);
    const r = fn(img.data, c.width, c.height, v);
    if (r) img.data.set(r);
    g.putImageData(img, 0, 0);
    return c;
  };
}
/* Zelfde bewerking per kanaal, via een opzoektabel */
function table(make) {
  return pixels((d, w, h, v) => {
    const f = make(v), t = [0, 1, 2].map(k => Uint8ClampedArray.from({ length: 256 }, (_, i) => f(i, k)));
    for (let i = 0; i < d.length; i += 4) {
      d[i] = t[0][d[i]]; d[i + 1] = t[1][d[i + 1]]; d[i + 2] = t[2][d[i + 2]];
    }
  });
}
const css = f => (base, v) => {
  const c = mk(base.width, base.height), g = ctxOf(c);
  g.filter = f(v); g.drawImage(base, 0, 0);
  return c;
};
function convolve(d, w, h, k, bias = 0) {
  const s = d.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) {
      let sum = bias;
      for (let j = -1, n = 0; j <= 1; j++) for (let q = -1; q <= 1; q++, n++) {
        if (k[n]) sum += k[n] * s[(clamp(y + j, 0, h - 1) * w + clamp(x + q, 0, w - 1)) * 4 + c];
      }
      d[i + c] = sum;
    }
  }
}
const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const R = (k, label, min, max, value, step = 1) => ({ k, label, type: 'range', min, max, value, step });

const FILTERS = {
  /* ----- Aanpassingen ----- */
  brightness: { group: 'adj', name: 'Helderheid en contrast', fields: [R('b', 'Helderheid', -100, 100, 0), R('c', 'Contrast', -100, 100, 0)],
    run: table(v => { const f = Math.tan((clamp(v.c, -100, 99) + 100) * Math.PI / 400); return i => (i - 127.5) * f + 127.5 + v.b * 1.27; }) },
  exposure: { group: 'adj', name: 'Belichting', fields: [R('e', 'Belichting', -3, 3, 0, 0.05), R('g', 'Gamma', 0.2, 3, 1, 0.05)],
    run: table(v => i => 255 * Math.pow(Math.min(1, i / 255 * 2 ** v.e), 1 / v.g)) },
  hue: { group: 'adj', name: 'Tint en verzadiging', key: 'Ctrl+U', fields: [R('h', 'Tint', -180, 180, 0), R('s', 'Verzadiging', -100, 100, 0), R('l', 'Lichtheid', -100, 100, 0)],
    run: pixels((d, w, h, v) => {
      const a = v.h * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      const m = [.299 + .701 * c + .168 * s, .587 - .587 * c + .33 * s, .114 - .114 * c - .497 * s,
        .299 - .299 * c - .328 * s, .587 + .413 * c + .035 * s, .114 - .114 * c + .292 * s,
        .299 - .3 * c + 1.25 * s, .587 - .588 * c - 1.05 * s, .114 + .886 * c - .203 * s];
      const sat = v.s < 0 ? 1 + v.s / 100 : 1 + v.s / 50, L = v.l / 100;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const o = [m[0] * r + m[1] * g + m[2] * b, m[3] * r + m[4] * g + m[5] * b, m[6] * r + m[7] * g + m[8] * b];
        const y = lum(o[0], o[1], o[2]);
        for (let k = 0; k < 3; k++) {
          const q = y + (o[k] - y) * sat;
          d[i + k] = L > 0 ? q + (255 - q) * L : q * (1 + L);
        }
      }
    }) },
  vibrance: { group: 'adj', name: 'Levendigheid', fields: [R('v', 'Levendigheid', -100, 100, 30)],
    run: pixels((d, w, h, v) => {
      for (let i = 0; i < d.length; i += 4) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
        const f = 1 + v.v / 100 * (1 - (mx - mn) / 255), y = lum(d[i], d[i + 1], d[i + 2]);
        for (let k = 0; k < 3; k++) d[i + k] = y + (d[i + k] - y) * f;
      }
    }) },
  temperature: { group: 'adj', name: 'Temperatuur', fields: [R('t', 'Koel – warm', -100, 100, 0), R('m', 'Groen – magenta', -100, 100, 0)],
    run: table(v => (i, k) => i + (k === 0 ? v.t * .4 : k === 2 ? -v.t * .4 : -v.m * .4)) },
  balance: { group: 'adj', name: 'Kleurbalans', fields: [R('r', 'Rood', -100, 100, 0), R('g', 'Groen', -100, 100, 0), R('b', 'Blauw', -100, 100, 0)],
    run: table(v => (i, k) => i + [v.r, v.g, v.b][k] * .6) },
  levels: { group: 'adj', name: 'Niveaus', key: 'Ctrl+L', fields: [R('lo', 'Zwartpunt', 0, 254, 0), R('g', 'Middentonen', .1, 4, 1, .05), R('hi', 'Witpunt', 1, 255, 255)],
    run: table(v => i => 255 * Math.pow(clamp((i - v.lo) / Math.max(1, v.hi - v.lo), 0, 1), 1 / v.g)) },
  shadows: { group: 'adj', name: 'Schaduwen en hooglichten', fields: [R('s', 'Schaduwen', -100, 100, 0), R('h', 'Hooglichten', -100, 100, 0)],
    run: table(v => i => { const x = i / 255; return i + v.s * (1 - x) ** 2 * x * 4 + v.h * x ** 2 * (1 - x) * 4; }) },
  auto: { group: 'adj', name: 'Automatisch corrigeren',
    run: pixels(d => {
      for (let k = 0; k < 3; k++) {
        const n = new Uint32Array(256); let tot = 0;
        for (let i = k; i < d.length; i += 4) if (d[i - k + 3]) { n[d[i]]++; tot++; }
        const cut = tot * .005; let lo = 0, hi = 255, a = 0, b = 0;
        while (lo < 254 && (a += n[lo]) < cut) lo++;
        while (hi > lo + 1 && (b += n[hi]) < cut) hi--;
        for (let i = k; i < d.length; i += 4) d[i] = (d[i] - lo) * 255 / (hi - lo);
      }
    }) },
  gray: { group: 'adj', name: 'Zwart-wit', run: css(() => 'grayscale(1)') },
  sepia: { group: 'adj', name: 'Sepia', run: css(() => 'sepia(1)') },
  invert: { group: 'adj', name: 'Kleuren omkeren', key: 'Ctrl+I', run: table(() => i => 255 - i) },
  posterize: { group: 'adj', name: 'Posterize', fields: [R('n', 'Niveaus', 2, 32, 5)],
    run: table(v => i => Math.round(i / 255 * (v.n - 1)) * 255 / (v.n - 1)) },
  threshold: { group: 'adj', name: 'Drempel', fields: [R('t', 'Drempel', 0, 255, 128)],
    run: pixels((d, w, h, v) => { for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = lum(d[i], d[i + 1], d[i + 2]) >= v.t ? 255 : 0; }) },

  /* ----- Filters ----- */
  blur: { group: 'fx', name: 'Vervagen', fields: [R('r', 'Straal', 0, 100, 6, .5), R('a', 'Sterkte', 0, 100, 100), { k: 'keep', label: 'Randen behouden', type: 'check', value: true }],
    run: (base, v) => {
      const b = css(q => `blur(${q.r}px)`)(base, v), s = ctxOf(b).getImageData(0, 0, b.width, b.height).data, k = v.a / 100;
      return pixels(d => {
        for (let i = 0; i < d.length; i += 4) {
          const a = d[i + 3], na = v.keep ? a : a + (s[i + 3] - a) * k;
          // Kleuren gewogen naar dekking mengen, zodat randen niet verkleuren
          const wb = v.keep ? k : k * s[i + 3], wo = v.keep ? 1 - k : (1 - k) * a, t = wb + wo;
          if (t > 0 && s[i + 3]) for (let c = 0; c < 3; c++) d[i + c] = (s[i + c] * wb + d[i + c] * wo) / t;
          d[i + 3] = na;
        }
      })(base, v);
    } },
  sharpen: { group: 'fx', name: 'Verscherpen', fields: [R('a', 'Sterkte', 0, 300, 80), R('r', 'Straal', .5, 10, 1.5, .5)],
    run: (base, v) => {
      const b = css(q => `blur(${q.r}px)`)(base, v);
      const s = ctxOf(b).getImageData(0, 0, b.width, b.height).data;
      return pixels(d => { for (let i = 0; i < d.length; i++) if (i % 4 !== 3) d[i] += (d[i] - s[i]) * v.a / 100; })(base, v);
    } },
  noise: { group: 'fx', name: 'Ruis', fields: [R('a', 'Hoeveelheid', 0, 150, 30), { k: 'm', label: 'Zwart-wit', type: 'check', value: true }],
    run: pixels((d, w, h, v) => {
      for (let i = 0; i < d.length; i += 4) {
        const n = (Math.random() - .5) * v.a;
        for (let k = 0; k < 3; k++) d[i + k] += v.m ? n : (Math.random() - .5) * v.a;
      }
    }) },
  pixelate: { group: 'fx', name: 'Pixels vergroten', fields: [R('s', 'Blokgrootte', 2, 100, 10)],
    run: (base, v) => {
      const s = mk(Math.ceil(base.width / v.s), Math.ceil(base.height / v.s));
      ctxOf(s).drawImage(base, 0, 0, base.width / v.s, base.height / v.s);
      const c = mk(base.width, base.height), g = ctxOf(c);
      g.imageSmoothingEnabled = false;
      g.drawImage(s, 0, 0, s.width * v.s, s.height * v.s);
      return c;
    } },
  vignette: { group: 'fx', name: 'Vignet', fields: [R('a', 'Sterkte', 0, 100, 60), R('s', 'Grootte', 0, 100, 45)],
    run: (base, v) => {
      const c = clone(base), g = ctxOf(c), w = c.width, h = c.height;
      const q = g.createRadialGradient(0, 0, v.s / 100, 0, 0, 1);
      q.addColorStop(0, 'rgba(0,0,0,0)'); q.addColorStop(1, `rgba(0,0,0,${v.a / 100})`);
      g.globalCompositeOperation = 'source-atop';
      g.translate(w / 2, h / 2); g.scale(w * .71, h * .71);
      g.fillStyle = q; g.fillRect(-1, -1, 2, 2);
      return c;
    } },
  glow: { group: 'fx', name: 'Gloed', fields: [R('r', 'Straal', 1, 80, 20), R('a', 'Sterkte', 0, 100, 50)],
    run: (base, v) => {
      const c = clone(base), g = ctxOf(c);
      g.globalCompositeOperation = 'screen'; g.globalAlpha = v.a / 100;
      g.filter = `blur(${v.r}px)`; g.drawImage(base, 0, 0);
      return c;
    } },
  emboss: { group: 'fx', name: 'Reliëf', run: pixels((d, w, h) => convolve(d, w, h, [-2, -1, 0, -1, 1, 1, 0, 1, 2])) },
  edges: { group: 'fx', name: 'Randen zoeken', run: pixels((d, w, h) => {
    convolve(d, w, h, [-1, -1, -1, -1, 8, -1, -1, -1, -1]);
    for (let i = 0; i < d.length; i++) if (i % 4 !== 3) d[i] = 255 - d[i];
  }) },
  scanlines: { group: 'fx', name: 'Scanlijnen', fields: [R('s', 'Afstand', 2, 40, 4), R('a', 'Sterkte', 0, 100, 40)],
    run: pixels((d, w, h, v) => {
      for (let y = 0; y < h; y++) if (y % v.s < v.s / 2) for (let i = y * w * 4, e = i + w * 4; i < e; i += 4)
        for (let k = 0; k < 3; k++) d[i + k] *= 1 - v.a / 100;
    }) },
};

function runFilter(id) {
  const f = FILTERS[id], l = needLayer();
  if (!l) return;
  const off = S.doc.sel ? editable(l) : { x: 0, y: 0 };
  const base = l.canvas;
  const apply = v => {
    l.canvas = mixBySelection(base, f.run(base, v), off);
    l.text = null;
    render();
  };
  if (!f.fields) { apply({}); return commit(f.name); }
  openDialog({
    title: f.name, fields: f.fields, side: true, live: true,
    onChange: apply,
    onOk: v => { apply(v); commit(f.name); },
    onCancel: () => restore(S.hi),
  });
}
