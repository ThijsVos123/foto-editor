// Maakt icon.ico uit de svg's: npx electron build/make-icon.js
const { app, BrowserWindow } = require('electron'), fs = require('fs'), path = require('path');
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false }); await w.loadURL('data:text/html,<p>');
  const big = fs.readFileSync(path.join(__dirname, '../app/icon.svg'), 'utf8'), small = fs.readFileSync(path.join(__dirname, 'icon-small.svg'), 'utf8');
  const draw = (svg, n) => w.webContents.executeJavaScript(`(async()=>{const i=new Image();i.src='data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}';await i.decode();const c=document.createElement('canvas');c.width=c.height=${n};c.getContext('2d').drawImage(i,0,0,${n},${n});return c.toDataURL().split(',')[1]})()`).then(s => Buffer.from(s, 'base64'));
  const sizes = [16, 24, 32, 48, 64, 128, 256], imgs = [];
  for (const n of sizes) imgs.push(await draw(n <= 32 ? small : big, n));
  const head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let off = head.length;
  sizes.forEach((n, i) => { const p = 6 + i * 16; head[p] = head[p + 1] = n % 256; head.writeUInt16LE(1, p + 4); head.writeUInt16LE(32, p + 6); head.writeUInt32LE(imgs[i].length, p + 8); head.writeUInt32LE(off, p + 12); off += imgs[i].length; });
  fs.writeFileSync(path.join(__dirname, 'icon.ico'), Buffer.concat([head, ...imgs]));
  if (process.env.PREVIEW) fs.writeFileSync(process.env.PREVIEW, await w.webContents.executeJavaScript(`(async()=>{const c=document.createElement('canvas');c.width=640;c.height=290;const g=c.getContext('2d');g.fillStyle='#1b1e23';g.fillRect(0,0,640,290);let x=15;for(const [s,n] of ${JSON.stringify(sizes.map((n, i) => [imgs[i].toString('base64'), n]).reverse())}){const i=new Image();i.src='data:image/png;base64,'+s;await i.decode();g.drawImage(i,x,15);x+=n+12}return c.toDataURL().split(',')[1]})()`), 'base64');
  app.quit();
});
