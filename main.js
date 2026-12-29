'use strict';
const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require('electron');
const fs = require('fs/promises');
const path = require('path');
const updater = require('./updater');

const IMAGES = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'svg'];
let win, dirty = false;

const readFile = async p => ({ name: path.basename(p), path: p, data: await fs.readFile(p) });

app.setAppUserModelId('local.foto-editor');
app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1500, height: 920, minWidth: 900, minHeight: 600,
    backgroundColor: '#1b1e23', title: 'Foto Editor', show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#1b1e23', symbolColor: '#c9ced6', height: 36 },
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'F12') win.webContents.toggleDevTools();
    if (i.key === 'F11') win.setFullScreen(!win.isFullScreen());
  });
  win.on('close', e => {
    if (!dirty) return;
    const keuze = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: ['Annuleren', 'Sluiten zonder opslaan'], defaultId: 0, cancelId: 0,
      title: 'Foto Editor', message: 'Er zijn wijzigingen die nog niet zijn opgeslagen.',
    });
    if (keuze === 0) e.preventDefault();
  });
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
});
app.on('window-all-closed', () => app.quit());

/* ---------- Instellingen en versies ---------- */
const settingsFile = () => path.join(app.getPath('userData'), 'instellingen.json');
const loadSettings = async () => {
  try { return { autoCheck: true, ...JSON.parse(await fs.readFile(settingsFile(), 'utf8')) }; } catch { return { autoCheck: true }; }
};
const shortcut = () => path.join(app.getPath('appData'), 'Microsoft/Windows/Start Menu/Programs/Foto Editor.lnk');
ipcMain.handle('settings', async (_e, change) => {
  const s = await loadSettings();
  if (change && typeof change.autoCheck === 'boolean') { s.autoCheck = change.autoCheck; await fs.writeFile(settingsFile(), JSON.stringify(s)); }
  const exe = process.env.PORTABLE_EXECUTABLE_FILE;
  if (change && typeof change.startMenu === 'boolean' && exe) {
    if (change.startMenu) shell.writeShortcutLink(shortcut(), 'create', { target: exe, cwd: path.dirname(exe), icon: exe, iconIndex: 0, appUserModelId: 'local.foto-editor', description: 'Foto Editor' });
    else await fs.rm(shortcut(), { force: true });
  }
  const startMenu = await fs.access(shortcut()).then(() => true, () => false);
  return { ...s, startMenu, canShortcut: !!exe, updateFailed: !!process.env.FE_UPDATE_FAILED, version: app.getVersion() };
});
// Fouten als waarde teruggeven, zodat de melding leesbaar blijft
const safe = fn => async (...a) => { try { return { ok: await fn(...a) }; } catch (e) { return { error: e.message }; } };
ipcMain.handle('versions', safe(() => updater.list()));
ipcMain.handle('install', safe(async (_e, version) => {
  await updater.install(version, p => { if (!win.isDestroyed()) win.webContents.send('progress', p); });
  const was = dirty;
  dirty = false; // de gebruiker heeft dit vooraf bevestigd
  try { await updater.swapAndRestart(); } catch (e) { dirty = was; throw e; }
}));

ipcMain.on('dirty', (_e, v) => { dirty = !!v; });
ipcMain.handle('open', async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [
      { name: 'Afbeeldingen en projecten', extensions: [...IMAGES, 'fep'] },
      { name: 'Alle bestanden', extensions: ['*'] },
    ],
  });
  return r.canceled ? null : readFile(r.filePaths[0]);
});
/* Bestand waarmee de exe is gestart ("Openen met") */
ipcMain.handle('startfile', () => {
  const p = process.argv.slice(1).find(a => [...IMAGES, 'fep'].includes(path.extname(a).slice(1).toLowerCase()));
  return p ? readFile(p).catch(() => null) : null;
});
ipcMain.handle('save', async (_e, { name, ext, label, data }) => {
  const r = await dialog.showSaveDialog(win, {
    defaultPath: `${name}.${ext}`, filters: [{ name: label, extensions: [ext] }],
  });
  if (r.canceled) return null;
  await fs.writeFile(r.filePath, Buffer.from(data));
  return path.basename(r.filePath);
});
