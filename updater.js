'use strict';
/* Versiebeheer via GitHub Releases. De nieuwe exe komt op de plek van de
   huidige te staan, zodat snelkoppelingen blijven werken. */
const { app } = require('electron');
const { spawn } = require('child_process');
const { createHash } = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { repository } = require('./package.json');

const REPO = repository.replace('github:', '');
const ASSET = 'FotoEditor.exe';
const OLDEST = '0.3.2'; // oudere versies kunnen zichzelf niet bijwerken
const exe = () => process.env.PORTABLE_EXECUTABLE_FILE; // alleen gevuld in de losse exe
let known = [], busy = false;

function compare(a, b) {
  const p = v => v.replace(/^v/, '').split(/[.-]/).map(n => parseInt(n, 10) || 0), x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}
async function list() {
  let r;
  try {
    r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'FotoEditor' }, signal: AbortSignal.timeout(15000),
    });
  } catch { throw new Error('Geen verbinding met GitHub. Controleer je internet.'); }
  if (r.status === 404) throw new Error('De GitHub-pagina met versies is niet gevonden.');
  if (r.status === 403 || r.status === 429) throw new Error('Te vaak gecontroleerd. Probeer het over een uur opnieuw.');
  if (!r.ok) throw new Error(`GitHub gaf een fout (${r.status}).`);
  known = (await r.json()).filter(v => !v.draft && !v.prerelease).map(v => {
    const a = v.assets.find(q => q.name === ASSET);
    return a && { version: v.tag_name.replace(/^v/, ''), date: v.published_at, notes: v.body || '', size: a.size, url: a.browser_download_url, digest: a.digest };
  }).filter(v => v && compare(v.version, OLDEST) >= 0).sort((a, b) => compare(b.version, a.version));
  const current = app.getVersion();
  return {
    current, canInstall: !!exe(),
    versions: known.map(({ version, date, notes, size }) => ({ version, date, notes, size, order: Math.sign(compare(version, current)) })),
  };
}
async function install(version, progress) {
  if (busy) throw new Error('Er wordt al een versie opgehaald.');
  const v = known.find(q => q.version === version), target = exe();
  if (!v) throw new Error('Deze versie is niet gevonden.');
  if (!target) throw new Error('Wisselen van versie kan alleen vanuit de losse exe.');
  if (!v.url.startsWith(`https://github.com/${REPO}/releases/download/`)) throw new Error('Onverwacht downloadadres.');
  if (!/^sha256:[0-9a-f]{64}$/.test(v.digest || '')) throw new Error('GitHub geeft geen controlegetal voor deze versie.');
  busy = true;
  const temp = target + '.download';
  let file;
  try {
    const r = await fetch(v.url);
    if (!r.ok) throw new Error(`Downloaden is mislukt (${r.status}).`);
    file = await fs.open(temp, 'w');
    const hash = createHash('sha256'); let n = 0;
    for await (const chunk of r.body) {
      hash.update(chunk); await file.writeFile(chunk); n += chunk.length;
      progress(Math.min(1, n / v.size));
    }
    await file.close(); file = null;
    if ('sha256:' + hash.digest('hex') !== v.digest) throw new Error('De download is beschadigd. Probeer het opnieuw.');
  } catch (e) {
    if (file) await file.close().catch(() => {});
    await fs.rm(temp, { force: true }).catch(() => {});
    if (['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw new Error('Geen toegang tot de map van het programma.');
    if (e.message === 'fetch failed' || e.message === 'terminated') throw new Error('De verbinding viel weg tijdens het downloaden.');
    throw e;
  } finally { busy = false; }
}
/* Windows houdt de exe op slot zolang het programma draait. Een los
   PowerShell-proces wacht daarom tot alles dicht is, wisselt de bestanden en
   start het programma weer. Lukt dat niet, dan start de oude versie met een melding. */
const SWAP = `
$t = $env:FE_TARGET; $n = "$t.download"; $o = "$t.old"; $ok = $false
for ($i = 0; $i -lt 90 -and -not $ok; $i++) {
  Start-Sleep -Milliseconds 700
  try {
    Remove-Item -LiteralPath $o -Force -ErrorAction SilentlyContinue
    Move-Item -LiteralPath $t -Destination $o -Force -ErrorAction Stop
    try { Move-Item -LiteralPath $n -Destination $t -Force -ErrorAction Stop; $ok = $true }
    catch { Move-Item -LiteralPath $o -Destination $t -Force }
  } catch {}
}
Remove-Item -LiteralPath $n, $o -Force -ErrorAction SilentlyContinue
Remove-Item Env:FE_TARGET
if (-not $ok) { $env:FE_UPDATE_FAILED = '1' }
Start-Process -FilePath $t
`;
function swapAndRestart() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PORTABLE_EXECUTABLE') && k !== 'FE_UPDATE_FAILED'));
  env.FE_TARGET = exe();
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const encoded = Buffer.from(SWAP, 'utf16le').toString('base64');
  // In twee stappen: een direct kindproces wordt door Windows meegesloten met dit programma
  const start = `Start-Process -FilePath '${ps}' -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encoded}' -ErrorAction Stop`;
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Het wisselen van versie kon niet starten.'));
    const p = spawn(ps, ['-NoProfile', '-NonInteractive', '-Command', start], { stdio: 'ignore', windowsHide: true, cwd: path.dirname(exe()), env });
    p.on('error', fail);
    p.on('exit', code => { if (code) return fail(); resolve(); app.quit(); });
  });
}
module.exports = { list, install, swapAndRestart };
