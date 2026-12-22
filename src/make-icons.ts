import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

/** Draws the icons from SVG so there are no opaque binaries to maintain by hand. */
const appIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
<defs><linearGradient id="g" x1=".2" y1="0" x2=".8" y2="1"><stop stop-color="#b9ecdd"/>
<stop offset=".52" stop-color="#7cc9d2"/><stop offset="1" stop-color="#6aa9d6"/></linearGradient>
<radialGradient id="s" cx=".25" cy="0" r=".8"><stop stop-color="#fff" stop-opacity=".75"/>
<stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<linearGradient id="w" x2="0" y2="1"><stop stop-color="#fff"/>
<stop offset="1" stop-color="#fff" stop-opacity=".76"/></linearGradient></defs>
<rect x="100" y="100" width="824" height="824" rx="190" fill="url(#g)"/>
<rect x="100" y="100" width="824" height="824" rx="190" fill="url(#s)"/>
<rect x="107" y="107" width="810" height="810" rx="184" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="12"/>
<path fill="url(#w)" d="M394 284h98v244H284V394a110 110 0 0 1 110-110z"/>
<path fill="#17777d" d="M532 284h98a110 110 0 0 1 110 110v134H532z"/>
<path fill="url(#w)" d="M284 568h208v172h-98a110 110 0 0 1-110-110z"/>
<path fill="url(#w)" d="M532 568h208v62a110 110 0 0 1-110 110h-98z"/></svg>`;
const tray = (size: number): string => `<svg xmlns="http://www.w3.org/2000/svg"
width="${size}" height="${size}" viewBox="0 0 18 18"><path d="M5 2h3.4v7H2V5a3 3 0 0 1 3-3zM9.6 2H13a3 3 0 0 1 3 3v4H9.6zM2 10.2h6.4V16H5a3 3 0 0 1-3-3zM9.6 10.2H16V13a3 3 0 0 1-3 3H9.6z"/></svg>`;

const draw = async (svg: string, size: number, file: string): Promise<void> => {
  const win = new BrowserWindow({
    show: false,
    width: size,
    height: size,
    useContentSize: true,
    transparent: true,
    frame: false,
    webPreferences: { offscreen: true },
  });
  const html = `<body style="margin:0;overflow:hidden;background:transparent">${svg}</body>`;
  await win.loadURL(`data:text/html,${encodeURIComponent(html)}`);
  await sleep(400);
  const shot = await win.webContents.capturePage();
  fs.writeFileSync(file, shot.toPNG());
  console.log(file, shot.getSize());
  win.destroy();
};

app.on('window-all-closed', () => undefined);
void app.whenReady().then(async () => {
  fs.mkdirSync('build', { recursive: true });
  await draw(appIcon, 1024, 'build/icon.png');
  await draw(tray(18), 18, 'static/trayTemplate.png');
  await draw(tray(36), 36, 'static/trayTemplate@2x.png');
  app.quit();
});
