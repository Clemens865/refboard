import { BrowserWindow, session } from 'electron';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkStyle, readStyle } from './style.ts';
import type { PageStyle } from './types.ts';

const WIDTH = 1440;
const HEIGHT = 1080;
const MAX_SCREENS = 8;

/** Common consent banners. Hidden, not accepted: the page is only being photographed. */
const HIDE_BANNERS = `
#onetrust-consent-sdk, #CybotCookiebotDialog, #CybotCookiebotDialogBodyUnderlay,
#usercentrics-root, #usercentrics-cmp-ui, #didomi-host, #cookiescript_injected,
#hs-eu-cookie-confirmation, #iubenda-cs-banner, #cmpbox, #cmpbox2, #BorlabsCookieBox,
#truste-consent-track, #axeptio_overlay, #termly-code-snippet-support,
.cky-consent-container, .cc-window, .osano-cm-window, .qc-cmp2-container,
[id^="sp_message_container"], [aria-label*="cookie" i][role="dialog"],
[id*="cookie-banner" i], [class*="cookie-banner" i], [class*="cookie-consent" i]
{ display: none !important; }`;

/** Catches home-made banners: any smallish floating box that talks about cookies. */
const HIDE_FLOATING = `
for (const el of document.querySelectorAll('body *')) {
  const { position } = getComputedStyle(el);
  if (position !== 'fixed' && position !== 'sticky') continue;
  const text = el.innerText ?? '';
  if (text.length < 1500 && /cookie/i.test(text) && !el.querySelector('nav'))
    el.style.setProperty('display', 'none', 'important');
} 0`;

/** Resolves once the page has painted its current scroll position. */
const PAINTED = `new Promise((done) =>
  requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done(0)))))`;

export interface PageCapture {
  title: string;
  url: string;
  screens: Buffer[];
  style?: PageStyle | undefined;
}

const withTimeout = <T>(work: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([work, sleep(ms, undefined, { ref: false })]);

/**
 * Photographs a page screen by screen in a hidden, sandboxed window with no stored logins.
 * Scrolling for real triggers lazy images and scroll animations, and separate screens stay
 * readable for Claude where one very tall image would be scaled down.
 */
export const capturePage = async (url: string): Promise<PageCapture> => {
  const isolated = session.fromPartition('capture');
  isolated.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  isolated.removeAllListeners('will-download');
  isolated.on('will-download', (event) => event.preventDefault());

  const win = new BrowserWindow({
    show: false,
    width: WIDTH,
    height: HEIGHT,
    useContentSize: true,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      session: isolated,
      backgroundThrottling: false,
    },
  });
  const { webContents: page } = win;
  try {
    page.setAudioMuted(true);
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    page.setUserAgent(page.getUserAgent().replace(/ (Electron|refboard)\/\S+/gi, ''));
    page.on('will-navigate', (event) => {
      if (!/^https?:/.test(event.url)) event.preventDefault();
    });

    let status = 200;
    page.on('did-navigate', (_event, _url, code) => (status = code));
    // Some pages never finish loading; whatever is there after 20 seconds is used.
    await withTimeout(page.loadURL(url), 20_000);
    if (!/^https?:/.test(page.getURL())) throw new Error('Page did not load');
    if (status >= 400) throw new Error(`Page answered with ${status}`);
    await page.insertCSS(HIDE_BANNERS);
    // Entrance animations hide the hero at first.
    await sleep(3000);

    const evaluate = async (code: string): Promise<number> =>
      Number(await withTimeout(page.executeJavaScript(code), 5000)) || 0;

    const screens: Buffer[] = [];
    let previous = -1;
    for (let i = 0; i < MAX_SCREENS; i++) {
      await evaluate(`window.scrollTo({ top: ${i * HEIGHT}, behavior: 'instant' }), 0`);
      await sleep(i === 0 ? 300 : 1100);
      const top = Math.round(await evaluate('window.scrollY'));
      if (i > 0 && top <= previous) break;
      await evaluate(HIDE_FLOATING);
      await evaluate(PAINTED);
      page.invalidate();
      await sleep(150);
      const shot = await withTimeout(page.capturePage(), 10_000);
      if (!shot || shot.isEmpty()) break;
      // The last screen usually overlaps the one before it; keep only the new part.
      const size = shot.getSize();
      const fresh = i === 0 ? HEIGHT : Math.min(HEIGHT, top - previous);
      const rows = Math.round((fresh / HEIGHT) * size.height);
      if (i > 0 && fresh < 40) break;
      const part =
        rows < size.height
          ? shot.crop({ x: 0, y: size.height - rows, width: size.width, height: rows })
          : shot;
      screens.push(part.toJPEG(85));
      previous = top;
    }
    if (!screens.length) throw new Error('Nothing was captured');
    // Read last, once scrolling has loaded everything. A page without it is still worth keeping.
    const raw: unknown = await withTimeout(
      page.executeJavaScript(`(${readStyle.toString()})()`),
      8000,
    ).catch(() => undefined);
    return { title: page.getTitle(), url: page.getURL(), screens, style: checkStyle(raw) };
  } finally {
    win.destroy();
  }
};
