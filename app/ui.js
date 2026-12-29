'use strict';
/* Schil: dialogen, menu's, panelen, muis, toetsenbord en bestanden. */

function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids); return n;
}
let toastT;
function toast(m) {
  $('#toast').textContent = m; $('#toast').classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => $('#toast').classList.remove('on'), Math.max(2200, m.length * 70));
}
const svg = d => `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;

/* ---------- Dialogen ---------- */
/* fields: {k, label, type: range|number|select|check|text|color, value, ...} */
function openDialog({ title, text, fields = [], side, live, okLabel = 'Toepassen', cancelLabel = 'Annuleren', onChange, onOk, onCancel }) {
  if (S.busy) return;
  S.busy = true;
  const v = {}, inputs = {}, box = el('div');
  let queued = 0;
  const changed = k => {
    if (!onChange || queued) return;
    queued = requestAnimationFrame(() => { queued = 0; onChange(v, k, set); });
  };
  const set = (k, x) => { v[k] = x; inputs[k].forEach(i => { if (i.type === 'checkbox') i.checked = x; else i.value = x; }); };
  for (const f of fields) {
    v[f.k] = f.value;
    const num = f.type === 'range' || f.type === 'number';
    const make = type => {
      const i = f.type === 'select' ? el('select') : el('input', { type });
      if (f.type === 'select') i.append(...f.options.map(([a, b]) => el('option', { value: a, textContent: b })));
      if (num) { i.min = f.min; i.max = f.max; i.step = f.step || 1; }
      if (type === 'checkbox') i.checked = f.value; else i.value = f.value;
      i.setAttribute('aria-label', f.label);
      i.oninput = () => {
        let x = type === 'checkbox' ? i.checked : i.value;
        if (num) { if (i.value === '' || isNaN(+x)) return; x = clamp(+x, f.min, f.max); }
        v[f.k] = x; inputs[f.k].forEach(o => { if (o !== i && o.type !== 'checkbox') o.value = x; });
        changed(f.k);
      };
      return i;
    };
    inputs[f.k] = f.type === 'range' ? [make('number'), make('range')] : [make({ number: 'number', check: 'checkbox', color: 'color' }[f.type] || 'text')];
    box.append(el('div', { className: 'field ' + f.type }, el('span', { textContent: f.label }), ...inputs[f.k]));
  }
  const ok = el('button', { className: 'primary', textContent: okLabel, type: 'submit' });
  const no = el('button', { textContent: cancelLabel, type: 'button' });
  const form = el('form', { method: 'dialog' }, el('h2', { textContent: title }));
  if (text) form.append(el('p', { textContent: text }));
  form.append(box, el('div', { className: 'actions' }, no, ok));
  const dlg = el('dialog', { className: side ? 'side' : '' }, form);
  document.body.append(dlg);
  const close = fn => { cancelAnimationFrame(queued); S.busy = false; dlg.close(); dlg.remove(); if (fn) fn(v); render(false); };
  form.onsubmit = e => { e.preventDefault(); close(onOk); };
  no.onclick = () => close(onCancel);
  dlg.oncancel = e => { e.preventDefault(); close(onCancel); };
  dlg.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(onCancel); } };
  if (side) dlg.show(); else dlg.showModal();
  if (live) changed();
}
/* Vraagt bevestiging als er niet-opgeslagen werk is */
function guard(fn) {
  if (!S.doc || !S.dirty) return fn();
  openDialog({ title: 'Niet opgeslagen', text: 'De huidige afbeelding heeft wijzigingen die nog niet zijn opgeslagen.', okLabel: 'Doorgaan zonder opslaan', onOk: () => setTimeout(fn) });
}

/* ---------- Bestanden ---------- */
const newDoc = (name, w, h, layers) => ({ name, w, h, layers, active: layers[layers.length - 1].id, sel: null });
const MAXDIM = 12000;
function dlgNew() {
  const presets = { '1920x1080': 'Full HD 1920 × 1080', '1080x1080': 'Vierkant 1080 × 1080', '1080x1920': 'Verhaal 1080 × 1920', '1280x720': 'Thumbnail 1280 × 720', '2480x3508': 'A4 op 300 dpi', '512x512': 'Icoon 512 × 512' };
  openDialog({
    title: 'Nieuwe afbeelding', okLabel: 'Maken',
    fields: [{ k: 'p', label: 'Formaat', type: 'select', options: Object.entries(presets), value: '1920x1080' },
      { k: 'w', label: 'Breedte (px)', type: 'number', min: 1, max: MAXDIM, value: 1920 }, { k: 'h', label: 'Hoogte (px)', type: 'number', min: 1, max: MAXDIM, value: 1080 },
      { k: 't', label: 'Transparant', type: 'check', value: false }, { k: 'c', label: 'Achtergrond', type: 'color', value: '#ffffff' }],
    onChange: (v, k, set) => { if (k === 'p') { const [w, h] = v.p.split('x'); set('w', +w); set('h', +h); } },
    onOk: v => {
      const c = mk(v.w, v.h);
      if (!v.t) { const g = ctxOf(c); g.fillStyle = v.c; g.fillRect(0, 0, c.width, c.height); }
      setDoc(newDoc('Naamloos', c.width, c.height, [newLayer('Achtergrond', c)]), 'Nieuw');
    },
  });
}
async function toCanvas(blob) {
  const img = new Image(), url = URL.createObjectURL(blob);
  try {
    img.src = url; await img.decode();
    const c = mk(img.naturalWidth || 1024, img.naturalHeight || 1024);
    ctxOf(c).drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
/* asLayer: toevoegen aan het open document */
async function loadBlob(name, blob, asLayer) {
  const base = name.replace(/\.[^.]+$/, '');
  try {
    if (/\.fep$/i.test(name)) return guardedSet(await readProject(await blob.text()), 'Project openen');
    if (/\.svg$/i.test(name)) blob = new Blob([blob], { type: 'image/svg+xml' });
    const c = await toCanvas(blob);
    if (asLayer && S.doc) {
      const l = newLayer(base, c, Math.round((S.doc.w - c.width) / 2), Math.round((S.doc.h - c.height) / 2));
      const k = Math.min(1, S.doc.w / c.width, S.doc.h / c.height);
      l.sx = l.sy = k;
      addLayer(l); setTool('move'); commit('Afbeelding toevoegen');
    } else guardedSet(newDoc(base, c.width, c.height, [newLayer('Achtergrond', c)]), 'Openen');
  } catch (e) { console.error(e); toast('Dit bestand kan niet worden geopend'); }
}
const guardedSet = (doc, label) => guard(() => setDoc(doc, label));
async function openFile(asLayer) {
  const f = await api.open();
  if (f) loadBlob(f.name, new Blob([f.data]), asLayer);
}
async function saveProject() {
  const d = S.doc, step = S.hi;
  const layers = d.layers.map(l => ({ ...l, canvas: l.canvas.toDataURL('image/png') }));
  const json = JSON.stringify({ app: 'foto-editor', version: 1, name: d.name, w: d.w, h: d.h, active: d.active, layers });
  const n = await api.save({ name: d.name, ext: 'fep', label: 'Foto Editor-project', data: new TextEncoder().encode(json) });
  if (n) { if (S.hi === step) setDirty(false); toast('Opgeslagen als ' + n); }
}
async function readProject(text) {
  const j = JSON.parse(text);
  if (j.app !== 'foto-editor' || !j.layers.length) throw new Error('Geen geldig project');
  const layers = [];
  for (const l of j.layers) {
    const c = await toCanvas(await (await fetch(l.canvas)).blob());
    layers.push({ ...l, canvas: c });
    layerId = Math.max(layerId, l.id + 1);
  }
  return { name: j.name, w: j.w, h: j.h, layers, active: j.active, sel: null };
}
function dlgExport() {
  const d = S.doc;
  openDialog({
    title: 'Exporteren', okLabel: 'Opslaan',
    fields: [{ k: 'f', label: 'Bestandstype', type: 'select', options: [['png', 'PNG'], ['jpeg', 'JPG'], ['webp', 'WebP']], value: 'png' },
      R('q', 'Kwaliteit (JPG en WebP)', 1, 100, 90), R('s', 'Schaal in %', 1, 400, 100)],
    onOk: async v => {
      const c = mk(d.w * v.s / 100, d.h * v.s / 100), g = ctxOf(c);
      if (v.f === 'jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
      g.drawImage(composite(mk(1, 1)), 0, 0, c.width, c.height);
      const step = S.hi, b = await new Promise(r => c.toBlob(r, 'image/' + v.f, v.q / 100));
      if (!b) return toast('Exporteren is mislukt, de afbeelding is te groot');
      const n = await api.save({ name: d.name, ext: v.f === 'jpeg' ? 'jpg' : v.f, label: v.f.toUpperCase(), data: new Uint8Array(await b.arrayBuffer()) });
      if (n) { if (S.hi === step && d.layers.length === 1) setDirty(false); toast('Geëxporteerd als ' + n); }
    },
  });
}
let clip = null;
async function copySel(cut) {
  const r = grabSelection(); if (!r) return;
  clip = r;
  if (cut) eraseMask(S.doc.sel, 'Knippen');
  try {
    const b = await new Promise(ok => r.canvas.toBlob(ok));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]);
  } catch (e) { console.warn('Windows-klembord niet beschikbaar', e); }
  if (!cut) toast('Gekopieerd');
}
function pasteCanvas(c) {
  if (!S.doc) return setDoc(newDoc('Geplakt', c.width, c.height, [newLayer('Achtergrond', c)]), 'Plakken');
  const same = clip && clip.canvas.width === c.width && clip.canvas.height === c.height;
  addLayer(newLayer('Geplakt', c, same ? clip.x : Math.round((S.doc.w - c.width) / 2), same ? clip.y : Math.round((S.doc.h - c.height) / 2)));
  setSelection(null); commit('Plakken');
}
async function pasteMenu() {
  try {
    for (const i of await navigator.clipboard.read()) {
      const t = i.types.find(x => x.startsWith('image/'));
      if (t) return pasteCanvas(await toCanvas(await i.getType(t)));
    }
  } catch (e) { console.warn(e); }
  if (clip) pasteCanvas(clone(clip.canvas)); else toast('Er staat geen afbeelding op het klembord');
}

/* ---------- Instellingen en versiebeheer ---------- */
let onProgress = () => {};
if (window.api) api.onProgress(p => onProgress(p));
async function dlgSettings() {
  if (S.busy) return;
  S.busy = true;
  const s = await api.settings();
  const status = el('p', { role: 'status' }), listEl = el('ul', { className: 'versions' }), bar = el('progress', { max: 1, value: 0, hidden: true });
  const check = el('button', { className: 'primary', type: 'button', textContent: 'Controleren op updates' });
  const shut = el('button', { type: 'button', textContent: 'Sluiten' });
  const auto = el('input', { type: 'checkbox', checked: s.autoCheck, onchange: () => api.settings({ autoCheck: auto.checked }) });
  const start = el('input', { type: 'checkbox', checked: s.startMenu, disabled: !s.canShortcut, onchange: async () => { start.checked = (await api.settings({ startMenu: start.checked })).startMenu; } });
  const dlg = el('dialog', { className: 'settings' },
    el('h2', { textContent: 'Instellingen' }),
    el('div', { className: 'row' }, el('div', { className: 'now' }, el('strong', { textContent: 'Versie ' + s.version }), status), check),
    bar, el('label', { className: 'row auto' }, auto, 'Bij het opstarten controleren op updates'),
    el('label', { className: 'row auto' }, start, 'In het startmenu, zodat je het kunt opzoeken'),
    el('h3', { textContent: 'Alle versies' }), listEl, el('div', { className: 'actions' }, shut));
  let installing = false;
  const close = () => { if (installing) return; S.busy = false; dlg.close(); dlg.remove(); render(false); };
  shut.onclick = close;
  dlg.oncancel = e => { e.preventDefault(); close(); };
  dlg.onkeydown = e => e.stopPropagation();
  const lock = on => { installing = on; dlg.querySelectorAll('button').forEach(b => { b.disabled = on; }); };

  const install = async (v, btn) => {
    // Eerste klik vraagt om bevestiging als er werk verloren zou gaan
    if (S.doc && S.dirty && !btn.dataset.sure) { btn.dataset.sure = 1; btn.textContent = 'Toch doorgaan'; status.textContent = 'Je hebt werk dat nog niet is opgeslagen. Dat gaat verloren als je nu van versie wisselt.'; return; }
    lock(true); bar.hidden = false; bar.value = 0;
    onProgress = p => { bar.value = p; status.textContent = p < 1 ? `Versie ${v.version} ophalen, ${Math.round(p * 100)}%` : 'Klaar, het programma sluit en start zo opnieuw op.'; };
    const r = await api.install(v.version);
    if (r.error) { lock(false); bar.hidden = true; status.textContent = r.error; }
  };
  const load = async () => {
    check.disabled = true; status.textContent = 'Bezig met controleren…';
    const r = await api.versions(); check.disabled = false;
    if (r.error) { status.textContent = r.error; listEl.replaceChildren(el('li', { textContent: 'Geen versies geladen.' })); return; }
    const { versions, canInstall } = r.ok, newest = versions[0];
    showUpdate(newest && newest.order > 0 ? newest.version : null);
    status.textContent = !newest ? 'Er staan nog geen versies op GitHub.' : newest.order > 0 ? `Versie ${newest.version} is beschikbaar.` : 'Je hebt de nieuwste versie.';
    listEl.replaceChildren(...versions.map(v => {
      const info = el('div', {}, el('strong', { textContent: v.version }), el('small', { textContent: ` ${new Date(v.date).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })}, ${Math.round(v.size / 1e6)} MB` }), el('p', { textContent: v.notes }));
      if (!v.order) return el('li', {}, info, el('em', { textContent: 'In gebruik' }));
      const b = el('button', { type: 'button', textContent: v.order > 0 ? 'Bijwerken' : 'Terugzetten', className: v === newest ? 'primary' : '' });
      if (canInstall) b.onclick = () => install(v, b); else { b.disabled = true; b.title = 'Kan alleen vanuit de losse exe'; }
      return el('li', {}, info, b);
    }));
  };
  check.onclick = load;
  document.body.append(dlg); dlg.showModal(); load();
}
function showUpdate(version) {
  const b = $('#update'); b.hidden = !version;
  if (version) b.textContent = `Update ${version} beschikbaar`;
}
$('#update').onclick = dlgSettings;
if (window.api) api.settings().then(async s => {
  if (s.updateFailed) toast('Wisselen van versie is mislukt. Sluit alle vensters van Foto Editor en probeer het opnieuw.');
  if (!s.autoCheck) return;
  const r = await api.versions(), v = r.ok && r.ok.versions[0];
  if (v && v.order > 0) showUpdate(v.version);
});

/* ---------- Dialogen voor pagina en selectie ---------- */
function dlgSize() {
  const { w, h } = S.doc;
  openDialog({
    title: 'Paginaformaat',
    fields: [{ k: 'w', label: 'Breedte (px)', type: 'number', min: 1, max: MAXDIM, value: w }, { k: 'h', label: 'Hoogte (px)', type: 'number', min: 1, max: MAXDIM, value: h },
      { k: 'r', label: 'Verhouding vast', type: 'check', value: true }],
    onChange: (v, k, set) => { if (!v.r) return; if (k === 'h') set('w', Math.max(1, Math.round(v.h * w / h))); else set('h', Math.max(1, Math.round(v.w * h / w))); },
    onOk: v => resizeImage(Math.round(v.w), Math.round(v.h)),
  });
}
function dlgCanvas() {
  const { w, h } = S.doc;
  openDialog({
    title: 'Canvasgrootte',
    fields: [{ k: 'w', label: 'Breedte (px)', type: 'number', min: 1, max: MAXDIM, value: w }, { k: 'h', label: 'Hoogte (px)', type: 'number', min: 1, max: MAXDIM, value: h },
      { k: 'ax', label: 'Horizontaal', type: 'select', options: [['0', 'Links vast'], ['.5', 'Midden vast'], ['1', 'Rechts vast']], value: '.5' },
      { k: 'ay', label: 'Verticaal', type: 'select', options: [['0', 'Boven vast'], ['.5', 'Midden vast'], ['1', 'Onder vast']], value: '.5' }],
    onOk: v => setCanvas(Math.round((w - v.w) * v.ax), Math.round((h - v.h) * v.ay), Math.round(v.w), Math.round(v.h), 'Canvasgrootte'),
  });
}
function dlgFeather() {
  if (!S.doc.sel) return toast('Maak eerst een selectie');
  openDialog({ title: 'Selectie verzachten', fields: [R('r', 'Straal', 1, 200, 10)], onOk: v => { setSelection(blurMask(S.doc.sel, v.r)); commit('Selectie verzachten'); } });
}
function selectLayerPixels() {
  const l = needLayer(); if (!l) return;
  setSelection(layerInDoc(l)); commit('Laaginhoud selecteren');
}
function fillWith(c) { drawOnLayer('Vullen', g => { g.fillStyle = c; g.fillRect(0, 0, S.doc.w, S.doc.h); }); }
/* Met een selectie: die pixels wissen. Zonder: de hele laag weg. */
function deleteKey() { if (S.doc.sel) eraseMask(S.doc.sel, 'Wissen'); else layerDelete(); }
function layerFlip(h) { const l = needLayer(); if (l) { if (h) l.sx *= -1; else l.sy *= -1; commit('Laag spiegelen'); } }
function layerRot(a) { const l = needLayer(); if (l) { l.rot += a * Math.PI / 180; commit('Laag draaien'); } }
function layerRaster() { const l = needLayer(); if (l) { editable(l); commit('Omzetten naar pixels'); } }
function layerFit() {
  const l = needLayer(); if (!l) return;
  const k = Math.min(S.doc.w / l.canvas.width, S.doc.h / l.canvas.height);
  Object.assign(l, { sx: k, sy: k, rot: 0, cx: S.doc.w / 2, cy: S.doc.h / 2 }); commit('Laag passend maken');
}
function renameLayer(l) {
  openDialog({ title: 'Laag hernoemen', okLabel: 'Hernoemen', fields: [{ k: 'n', label: 'Naam', type: 'text', value: l.name }], onOk: v => { const x = S.doc.layers.find(q => q.id === l.id); if (x && v.n.trim()) { x.name = v.n.trim(); commit('Laag hernoemen'); } } });
}

/* ---------- Menu's ---------- */
/* [label, sneltoets, functie, altijd beschikbaar] */
const fx = g => Object.entries(FILTERS).filter(([, f]) => f.group === g).map(([id, f]) => [f.name + (f.fields ? '…' : ''), f.key || '', () => runFilter(id)]);
const MENUS = {
  Bestand: [['Nieuw…', 'Ctrl+N', () => guard(dlgNew), 1], ['Openen…', 'Ctrl+O', () => openFile(false), 1], ['Afbeelding als laag…', 'Ctrl+Shift+O', () => openFile(true)], 0,
    ['Project opslaan…', 'Ctrl+S', saveProject], ['Exporteren…', 'Ctrl+E', dlgExport], 0, ['Instellingen…', 'Ctrl+,', dlgSettings, 1], 0, ['Afsluiten', 'Alt+F4', () => window.close(), 1]],
  Bewerken: [['Ongedaan maken', 'Ctrl+Z', undo], ['Opnieuw', 'Ctrl+Y', redo], 0, ['Knippen', 'Ctrl+X', () => copySel(true)], ['Kopiëren', 'Ctrl+C', () => copySel(false)], ['Plakken', 'Ctrl+V', pasteMenu, 1], ['Wissen (selectie of laag)', 'Delete', deleteKey], 0,
    ['Vullen met voorgrondkleur', 'Alt+Backspace', () => fillWith(S.fg)], ['Vullen met achtergrondkleur', 'Ctrl+Backspace', () => fillWith(S.bg)]],
  Pagina: [['Paginaformaat…', 'Ctrl+Alt+I', dlgSize], ['Canvasgrootte…', 'Ctrl+Alt+C', dlgCanvas], 0, ['Rechtsom draaien', '', () => rotateDoc(1)], ['Linksom draaien', '', () => rotateDoc(-1)], ['Horizontaal spiegelen', '', () => flipDoc(true)], ['Verticaal spiegelen', '', () => flipDoc(false)]],
  Laag: [['Nieuwe laag', 'Ctrl+Shift+N', layerAdd], ['Dupliceren', 'Ctrl+D', layerDuplicate], ['Selectie naar nieuwe laag', 'Ctrl+J', layerFromSelection], ['Hernoemen…', 'F2', () => { const l = activeLayer(); if (l) renameLayer(l); }], ['Verwijderen', '', layerDelete], 0,
    ['Omhoog', 'Ctrl+]', () => layerMove(S.doc.active, layerIndex() + 1)], ['Omlaag', 'Ctrl+[', () => layerMove(S.doc.active, layerIndex() - 1)], 0,
    ['Horizontaal spiegelen', '', () => layerFlip(true)], ['Verticaal spiegelen', '', () => layerFlip(false)], ['90° rechtsom', '', () => layerRot(90)], ['90° linksom', '', () => layerRot(-90)], ['Passend maken op pagina', '', layerFit], ['Omzetten naar pixels', '', layerRaster], 0,
    ['Samenvoegen met onderliggende', 'Ctrl+M', layerMergeDown], ['Alles samenvoegen', 'Ctrl+Shift+M', flatten]],
  Aanpassingen: fx('adj'), Filter: fx('fx'),
  Selecteren: [['Alles', 'Ctrl+A', selectAll], ['Deselecteren', 'Ctrl+Shift+A', deselect], ['Omkeren', 'Ctrl+Shift+I', invertSelection], ['Inhoud van laag', '', selectLayerPixels], ['Verzachten…', '', dlgFeather]],
  Beeld: [['Inzoomen', 'Ctrl++', () => zoomCenter(S.zoom * 1.25)], ['Uitzoomen', 'Ctrl+-', () => zoomCenter(S.zoom / 1.25)], ['Passend', 'Ctrl+0', fitView], ['Ware grootte', 'Ctrl+1', () => zoomCenter(1)]],
};
const KEYS = {};
function closeMenus() { document.querySelectorAll('.menu.open').forEach(m => m.classList.remove('open')); }
for (const [name, items] of Object.entries(MENUS)) {
  const drop = el('div', { className: 'drop' });
  for (const it of items) {
    if (!it) { drop.append(el('hr')); continue; }
    const [label, key, fn, always] = it;
    const run = () => { if (!S.busy && !st && !drag && (always || S.doc)) fn(); };
    if (key && key !== 'Alt+F4') KEYS[key.toLowerCase()] = run;
    const b = el('button', { onclick: () => { closeMenus(); run(); } }, el('span', { textContent: label }), el('kbd', { textContent: key }));
    b.dataset.doc = always ? '' : '1'; drop.append(b);
  }
  const m = el('div', { className: 'menu' });
  const open = () => { closeMenus(); drop.querySelectorAll('button').forEach(b => { b.disabled = S.busy || (b.dataset.doc && !S.doc); }); m.classList.add('open'); };
  m.append(el('button', { textContent: name, onclick: () => m.classList.contains('open') ? closeMenus() : open(), onpointerenter: () => { if ($('.menu.open')) open(); } }), drop);
  $('#menus').append(m);
}
addEventListener('pointerdown', e => { if (!e.target.closest('.menu')) closeMenus(); });

/* ---------- Gereedschapsbalk en opties ---------- */
for (const t of Object.values(TOOLS)) {
  const b = el('button', { title: `${t.name} (${t.key})`, innerHTML: svg(t.icon), onclick: () => setTool(t.id) });
  b.setAttribute('aria-label', t.name); t.button = b; $('#tools').append(b);
}
function setTool(id) {
  if (st || S.busy) return;
  const old = TOOLS[S.tool];
  if (gest && old.cancel) old.cancel();
  old.button.classList.remove('on');
  S.tool = id; S.crop = null; drag = null;
  TOOLS[id].button.classList.add('on');
  view.style.cursor = TOOLS[id].cursor;
  if (id === 'crop' && S.doc) resetCrop();
  buildOptions(); syncText(); render(false);
}
function buildOptions() {
  const t = TOOLS[S.tool], o = S.opt[t.id], bar = $('#options');
  bar.replaceChildren(el('strong', { textContent: t.name }));
  for (const f of t.opts) {
    if (f.type === 'button') { bar.append(el('button', { textContent: f.label, onclick: () => { if (S.doc && !S.busy) f.run(); } })); continue; }
    const set = v => { o[f.k] = v; if (f.changed) f.changed(v); render(false); };
    const done = () => { if (f.done) f.done(); };
    const lab = el('label', {}, f.label);
    if (f.type === 'select') {
      const s = el('select', { onchange: () => { set(s.value); done(); s.blur(); } }, ...f.options.map(([a, b]) => el('option', { value: a, textContent: b })));
      s.value = o[f.k]; lab.append(s);
    } else if (f.type === 'check') lab.prepend(el('input', { type: 'checkbox', checked: o[f.k], onchange: e => { set(e.target.checked); done(); } }));
    else {
      const r = el('input', { type: 'range', min: f.min, max: f.max, value: o[f.k] }), n = el('input', { type: 'number', min: f.min, max: f.max, value: o[f.k] });
      r.oninput = () => { n.value = r.value; set(+r.value); };
      n.oninput = () => { if (n.value === '') return; const v = clamp(+n.value, f.min, f.max); r.value = v; set(v); };
      r.onchange = n.onchange = () => { n.value = o[f.k]; done(); };
      lab.append(r, n, f.unit);
    }
    bar.append(lab);
  }
}
function setColor(which, v) {
  S[which] = v; $('#' + which).value = v;
  if (which === 'fg' && S.tool === 'text' && updateText({ color: v })) S.textDirty = true;
}
const textDone = () => { if (S.textDirty) { S.textDirty = false; commit('Tekst aanpassen'); } };
for (const c of ['fg', 'bg']) { $('#' + c).value = S[c]; $('#' + c).oninput = e => setColor(c, e.target.value); $('#' + c).onchange = textDone; }
const swapColors = () => { const a = S.fg; setColor('fg', S.bg); setColor('bg', a); textDone(); };
$('#swap').onclick = swapColors;

function syncText() {
  const l = activeLayer(), on = S.tool === 'text' && l && l.text, a = $('#textarea');
  $('#textpanel').hidden = !on;
  if (on && a.value !== l.text.text) a.value = l.text.text;
}
$('#textarea').oninput = e => { if (updateText({ text: e.target.value })) S.textDirty = true; };
$('#textarea').onchange = textDone;
$('#textarea').onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') e.target.blur(); };

/* ---------- Panelen ---------- */
const BLENDS = [['source-over', 'Normaal'], ['multiply', 'Vermenigvuldigen'], ['screen', 'Bleken'], ['overlay', 'Bedekken'], ['darken', 'Donkerder'], ['lighten', 'Lichter'], ['color-dodge', 'Kleur tegenhouden'], ['color-burn', 'Kleur doordrukken'], ['hard-light', 'Fel licht'], ['soft-light', 'Zwak licht'], ['difference', 'Verschil'], ['exclusion', 'Uitsluiting'], ['hue', 'Tint'], ['saturation', 'Verzadiging'], ['color', 'Kleur'], ['luminosity', 'Lichtsterkte'], ['lighter', 'Optellen']];
$('#blend').append(...BLENDS.map(([a, b]) => el('option', { value: a, textContent: b })));
$('#blend').onchange = e => { const l = activeLayer(); if (l && !S.busy) { l.blend = e.target.value; commit('Mengmodus'); e.target.blur(); } };
$('#lop').oninput = e => { const l = activeLayer(); if (l && !S.busy) { l.opacity = e.target.value / 100; $('#lop-val').value = e.target.value + '%'; render(); } };
$('#lop').onchange = () => { if (activeLayer() && !S.busy) commit('Dekking'); };
for (const [name, d, fn] of [['Nieuwe laag', 'M12 5v14M5 12h14', layerAdd], ['Afbeelding als laag', 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 5M16 9h.01', () => openFile(true)], ['Dupliceren', 'M8 8h12v12H8zM16 8V4H4v12h4', layerDuplicate], ['Samenvoegen met onderliggende', 'M12 3v11M8 10l4 4 4-4M4 20h16', layerMergeDown], ['Verwijderen', 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14', layerDelete]]) {
  const b = el('button', { title: name, innerHTML: svg(d), onclick: () => { if (S.doc && !S.busy) fn(); } });
  b.setAttribute('aria-label', name); $('#layerbtns').append(b);
}
const thumbs = new WeakMap(); // canvas -> miniatuur
function thumb(c) {
  if (!thumbs.has(c)) {
    const t = mk(88, 68), k = Math.min(88 / c.width, 68 / c.height);
    ctxOf(t).drawImage(c, (88 - c.width * k) / 2, (68 - c.height * k) / 2, c.width * k, c.height * k);
    thumbs.set(c, t);
  }
  return clone(thumbs.get(c));
}
let dragId = null;
function buildLayers() {
  $('#layers').replaceChildren(...[...S.doc.layers].reverse().map(l => {
    const eye = el('button', { textContent: l.visible ? '👁' : '–', title: l.visible ? 'Verbergen' : 'Tonen', onclick: e => { e.stopPropagation(); if (S.busy) return; l.visible = !l.visible; commit(l.visible ? 'Laag tonen' : 'Laag verbergen'); } });
    const li = el('li', { draggable: true, className: (l.id === S.doc.active ? 'on ' : '') + (l.visible ? '' : 'off') }, eye, thumb(l.canvas), el('span', { textContent: l.name, title: l.name }),
      el('button', { className: 'del', textContent: '✕', title: 'Laag verwijderen', onclick: e => { e.stopPropagation(); if (S.busy) return; S.doc.active = l.id; layerDelete(); } }));
    li.onclick = () => { if (S.busy) return; document.activeElement.blur(); S.doc.active = l.id; if (S.tool === 'text' && l.text) { const { text, color, ...o } = l.text; Object.assign(S.opt.text, o); buildOptions(); } refresh(); };
    li.ondblclick = () => renameLayer(l);
    li.ondragstart = e => { dragId = l.id; e.dataTransfer.effectAllowed = 'move'; };
    li.ondragend = () => { dragId = null; };
    li.ondragover = e => { if (dragId) { e.preventDefault(); li.classList.add('over'); } };
    li.ondragleave = () => li.classList.remove('over');
    li.ondrop = e => { if (!dragId) return; e.preventDefault(); e.stopPropagation(); if (!S.busy) layerMove(dragId, S.doc.layers.findIndex(q => q.id === l.id)); dragId = null; };
    return li;
  }));
}
function refresh() {
  if (!S.doc) return;
  render(); buildLayers(); syncText(); showStatus();
  const l = activeLayer();
  if (l) { $('#blend').value = l.blend; $('#lop').value = Math.round(l.opacity * 100); $('#lop-val').value = Math.round(l.opacity * 100) + '%'; }
  $('#history').replaceChildren(...S.hist.map((h, i) => el('li', { textContent: h.label, className: i === S.hi ? 'on' : i > S.hi ? 'undone' : '', onclick: () => { if (!S.busy) restore(i); } })));
  const on = $('#history .on'); if (on) on.scrollIntoView({ block: 'nearest' });
  $('#doctitle').textContent = S.doc.name + (S.dirty ? ' •' : '');
}
function showStatus() {
  if (!S.doc) return;
  const m = S.mouse, z = Math.round(S.zoom * 100) + '%';
  $('#status').textContent = `${S.doc.w} × ${S.doc.h} px   |   ${z}` + (m ? `   |   X ${Math.floor(m.x)}  Y ${Math.floor(m.y)}` : '');
  $('#status').style.whiteSpace = 'pre';
  $('#z-val').value = z; $('#z').value = Math.log2(S.zoom) * 18;
}
const nav = $('#nav'); nav.width = 488; nav.height = 260;
let navK = 1, navX = 0, navY = 0;
function paintNavigator() {
  const g = nav.getContext('2d'), d = S.doc, r = stageRect();
  navK = Math.min(488 / d.w, 260 / d.h) * .94; navX = (488 - d.w * navK) / 2; navY = (260 - d.h * navK) / 2;
  g.clearRect(0, 0, 488, 260); g.fillStyle = '#fff'; g.fillRect(navX, navY, d.w * navK, d.h * navK);
  g.imageSmoothingQuality = 'medium'; g.drawImage(comp, navX, navY, d.w * navK, d.h * navK);
  g.strokeStyle = '#0aa2c0'; g.lineWidth = 3;
  const x0 = Math.max(2, navX - S.px / S.zoom * navK), y0 = Math.max(2, navY - S.py / S.zoom * navK);
  const x1 = Math.min(486, navX + (r.width - S.px) / S.zoom * navK), y1 = Math.min(258, navY + (r.height - S.py) / S.zoom * navK);
  g.strokeRect(x0, y0, x1 - x0, y1 - y0);
}
nav.onpointerdown = nav.onpointermove = e => {
  if (!S.doc || !(e.buttons & 1)) return;
  const b = nav.getBoundingClientRect(), r = stageRect();
  S.px = r.width / 2 - ((e.clientX - b.x) * 488 / b.width - navX) / navK * S.zoom;
  S.py = r.height / 2 - ((e.clientY - b.y) * 260 / b.height - navY) / navK * S.zoom;
  render(false);
};
$('#z').oninput = e => { if (S.doc) zoomCenter(2 ** (e.target.value / 18)); };
$('#z-in').onclick = () => { if (S.doc) zoomCenter(S.zoom * 1.25); };
$('#z-out').onclick = () => { if (S.doc) zoomCenter(S.zoom / 1.25); };

/* ---------- Muis op het canvas ---------- */
const toDoc = e => { const r = stageRect(); return { x: (e.clientX - r.x - S.px) / S.zoom, y: (e.clientY - r.y - S.py) / S.zoom }; };
let pan = null, space = false, active = false;
view.onpointerdown = e => {
  if (!S.doc) return;
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  view.setPointerCapture(e.pointerId);
  if (e.button === 1 || space || TOOLS[S.tool].pan) { pan = { x: e.clientX - S.px, y: e.clientY - S.py }; view.style.cursor = 'grabbing'; return; }
  if (e.button || S.busy) return;
  active = true; S.mouse = toDoc(e); TOOLS[S.tool].down(S.mouse, e);
};
view.onpointermove = e => {
  if (!S.doc) return;
  if (pan) { S.px = e.clientX - pan.x; S.py = e.clientY - pan.y; return render(false); }
  const t = TOOLS[S.tool];
  if (active && t.move) {
    const all = t.brush ? e.getCoalescedEvents() : [];
    for (const q of all.length ? all : [e]) t.move(toDoc(q), q);
  } else if (t.hover) t.hover(toDoc(e), e);
  S.mouse = toDoc(e); showStatus(); if (t.brush) render(false);
};
const release = e => {
  if (pan) { pan = null; view.style.cursor = space ? 'grab' : TOOLS[S.tool].cursor; return; }
  if (!active) return;
  active = false; const t = TOOLS[S.tool]; if (t.up) t.up(toDoc(e), e);
};
view.onpointerup = release; view.onpointercancel = release;
view.onpointerleave = () => { S.mouse = null; render(false); };
view.ondblclick = e => { const t = TOOLS[S.tool]; if (S.doc && !S.busy && t.enter) t.enter(e); };
$('#stage').addEventListener('wheel', e => {
  if (!S.doc || e.target !== view) return;
  e.preventDefault(); const r = stageRect();
  if (e.shiftKey) { S.px -= e.deltaY || e.deltaX; render(false); } else zoomAt(S.zoom * 2 ** (-e.deltaY / 400), e.clientX - r.x, e.clientY - r.y);
}, { passive: false });

/* ---------- Toetsenbord ---------- */
const typing = () => /^(TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || document.activeElement.matches('input[type=text],input[type=number]');
addEventListener('keydown', e => {
  if (typing()) return;
  if (e.key === ' ') { e.preventDefault(); if (!space) { space = true; view.style.cursor = 'grab'; } return; }
  const code = e.code.startsWith('Bracket') ? (e.code === 'BracketLeft' ? '[' : ']') : e.code === 'Equal' || e.code === 'NumpadAdd' ? '+' : e.code === 'Minus' || e.code === 'NumpadSubtract' ? '-' : e.key.toLowerCase();
  const combo = (e.ctrlKey ? 'ctrl+' : '') + (e.altKey ? 'alt+' : '') + (e.shiftKey && code !== '+' ? 'shift+' : '') + code;
  if (combo === 'ctrl+v') return; // via het paste-event
  const run = KEYS[combo === 'backspace' ? 'delete' : combo] || (combo === 'ctrl+shift+z' && KEYS['ctrl+y']);
  if (run) { e.preventDefault(); return run(); }
  if (e.ctrlKey || e.altKey || S.busy) return;
  const t = TOOLS[S.tool];
  if (e.key === 'Enter' && t.enter && S.doc) return t.enter(e);
  if (e.key === 'Escape') { if (gest || S.crop) t.cancel(); else if (S.doc && !st) deselect(); return; }
  if (code === 'x') return swapColors();
  if ((code === '[' || code === ']') && 'size' in S.opt[S.tool]) {
    const o = S.opt[S.tool]; o.size = clamp(Math.round(code === ']' ? o.size * 1.15 + 1 : o.size / 1.15 - 1), 1, 500);
    if (S.tool !== 'text') { buildOptions(); render(false); } return;
  }
  if (/^arrow/.test(code) && S.doc && S.tool === 'move' && document.activeElement.type !== 'range') {
    const l = activeLayer(), n = e.shiftKey ? 10 : 1; if (!l) return; e.preventDefault();
    l.cx += { arrowleft: -n, arrowright: n }[code] || 0; l.cy += { arrowup: -n, arrowdown: n }[code] || 0; return commit('Verplaatsen');
  }
  const hit = Object.values(TOOLS).find(q => q.key.toLowerCase() === code);
  if (hit && !e.shiftKey) setTool(hit.id);
});
addEventListener('keyup', e => { if (e.key === ' ') { space = false; if (!pan) view.style.cursor = TOOLS[S.tool].cursor; } });
addEventListener('blur', () => { space = false; });

/* ---------- Plakken en slepen ---------- */
addEventListener('paste', async e => {
  if (typing() || S.busy) return;
  const f = [...e.clipboardData.files].find(x => x.type.startsWith('image/'));
  try { if (f) pasteCanvas(await toCanvas(f)); else if (clip && S.doc) pasteCanvas(clone(clip.canvas)); else toast('Er staat geen afbeelding op het klembord'); }
  catch { toast('Plakken is mislukt'); }
});
addEventListener('dragover', e => { e.preventDefault(); if (!dragId) $('#stage').classList.add('drop-over'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('#stage').classList.remove('drop-over'); });
addEventListener('drop', async e => {
  e.preventDefault(); $('#stage').classList.remove('drop-over');
  if (S.busy) return;
  for (const f of [...e.dataTransfer.files]) await loadBlob(f.name, f, true);
});

$('#s-open').onclick = () => openFile(false);
$('#s-new').onclick = dlgNew;
new ResizeObserver(resizeView).observe($('#stage'));
setTool('move'); resizeView();
if (window.api) api.startFile().then(f => { if (f) loadBlob(f.name, new Blob([f.data])); });
