import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import type { Board } from '../../src/types.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'refboard-e2e-'));
const root = path.join(tmp, 'boards');
const icon = path.resolve('build/icon.png');
let app: ElectronApplication;
let page: Page;
let widget: Page;
let site: http.Server;
let url: string;

const board = (name: string): Board =>
  JSON.parse(fs.readFileSync(path.join(root, name, 'board.json'), 'utf8')) as Board;
const until = async (check: () => boolean, what: string): Promise<void> => {
  for (let i = 0; i < 150; i++) {
    if (check()) return;
    await sleep(100);
  }
  assert.fail(`Timed out: ${what}`);
};

before(async () => {
  site = http.createServer((req, res) => {
    if (req.url !== '/') return void res.writeHead(404).end();
    res.setHeader('content-type', 'text/html')
      .end(`<title>Test site</title><style>h1{font:700 64px/1.1 Georgia;color:oklch(1 0 0)}button{background:#17777d;color:#fff;border:0;border-radius:12px}</style>
      <body style="margin:0"><div id="onetrust-consent-sdk" style="position:fixed;inset:0;background:red"></div>
      <h1 style="position:absolute;margin:0">Big heading</h1><button style="position:absolute;top:200px">Start</button>
      <div style="position:fixed;bottom:0;right:0;width:400px;height:200px;background:#fff">We use cookies</div>
      ${['#246', '#642', '#264'].map((c) => `<div style="height:900px;background:${c}"></div>`).join('')}`);
  });
  await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  app = await _electron.launch({
    args: ['.'],
    env: {
      ...(process.env as Record<string, string>),
      REFBOARD_ROOT: root,
      REFBOARD_USER_DATA: path.join(tmp, 'data'),
    },
  });
  await until(() => app.windows().some((w) => w.url().endsWith('index.html')), 'window');
  page = app.windows().find((w) => w.url().endsWith('index.html')) as Page;
  await page.waitForSelector('#boards option', { state: 'attached' });
});

after(async () => {
  await app?.close();
  site?.closeAllConnections();
  site?.close();
});

test('starts as just the icon and opens a small canvas from the eye', async () => {
  const windows = (): Promise<Record<string, { visible: boolean; x: number; width: number }>> =>
    app.evaluate(({ BrowserWindow }) =>
      Object.fromEntries(
        BrowserWindow.getAllWindows().map((w) => [
          w.webContents.getURL().split('/').pop(),
          { visible: w.isVisible(), ...w.getBounds() },
        ]),
      ),
    );
  await until(() => app.windows().some((w) => w.url().endsWith('widget.html')), 'icon');
  for (let i = 0; i < 100 && !(await windows())['widget.html']?.visible; i++) await sleep(100);
  const closed = await windows();
  assert.equal(closed['index.html']?.visible, false);
  assert.equal(closed['toast.html']?.visible, false);
  assert.equal(closed['widget.html']?.visible, true);
  widget = app.windows().find((w) => w.url().endsWith('widget.html')) as Page;
  await widget.click('#eye');
  await widget.waitForSelector('#eye[aria-pressed="true"]');
  const open = await windows();
  assert.equal(open['index.html']?.visible, true);
  assert.equal(open['index.html']?.width, 760);
  await widget.click('#eye');
  await widget.waitForSelector('#eye[aria-pressed="false"]');
  await widget.click('#eye');
  await widget.waitForSelector('#eye[aria-pressed="true"]');
});

test('creates a board through the dialog', async () => {
  await page.click('#new');
  await page.fill('#name', 'Acme / Web');
  await page.keyboard.press('Enter');
  await until(() => fs.existsSync(path.join(root, 'Acme Web', 'board.json')), 'board folder');
  assert.equal(await page.inputValue('#boards'), 'Acme Web');
});

test('drops an image on the icon, keeping its source', async () => {
  const data = fs.readFileSync(icon).toString('base64');
  await widget.evaluate((base64) => {
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    transfer.items.add(new File([bytes], 'Hero shot.png', { type: 'image/png' }));
    transfer.setData('text/uri-list', 'https://example.com/work');
    window.dispatchEvent(
      new DragEvent('drop', {
        dataTransfer: transfer,
        clientX: 300,
        clientY: 200,
        cancelable: true,
      }),
    );
  }, data);
  await until(() => board('Acme Web').items.length === 1, 'image');
  await widget.waitForSelector('body[data-state="done"]');
  const [item] = board('Acme Web').items;
  assert.equal(item?.source, 'https://example.com/work');
  assert.deepEqual(item?.images, ['001-hero-shot.png']);
  assert.equal(item?.h, item?.w);
  assert.deepEqual(
    fs.readFileSync(path.join(root, 'Acme Web', '001-hero-shot.png')),
    fs.readFileSync(icon),
  );
});

test('captures a page without repeating or missing content', async () => {
  await page.evaluate((u) => window.refboard.addText(u), url);
  await until(() => board('Acme Web').items[1]?.status === undefined, 'capture');
  const item = board('Acme Web').items[1];
  assert.equal(item?.title, 'Test site');
  assert.equal(item?.images.length, 3);
  const h1 = item?.style?.text.find((t) => t.role === 'h1');
  assert.deepEqual([h1?.font, h1?.size, h1?.weight], ['Georgia', '64px', '700']);
  assert.ok(item?.style?.textColors.includes('#ffffff'));
  assert.deepEqual(item?.style?.buttons, ['#17777d with #ffffff text']);
  assert.deepEqual(item?.style?.radii, ['12px']);
  // 2700 px of page at 1440 px wide, shown 360 px wide.
  assert.ok(Math.abs((item?.h ?? 0) - 675) <= 2, `height ${item?.h}`);
});

test('keeps the link when a page fails', async () => {
  await page.evaluate((u) => window.refboard.addText(u), `${url}missing`);
  await until(() => board('Acme Web').items[2]?.status === 'failed', 'failure');
  assert.equal(board('Acme Web').items[2]?.source, `${url}missing`);
});

test('moves, annotates and deletes', async () => {
  await page.evaluate(() => window.refboard.addText('Warm, quiet, lots of air'));
  await page.waitForSelector('[data-id="4"]');
  await page.click('#fit');
  const box = await page.locator('[data-id="1"] .frame').boundingBox();
  assert.ok(box);
  const before = board('Acme Web').items[0]?.x ?? 0;
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 30, { steps: 4 });
  await page.mouse.up();
  await until(() => (board('Acme Web').items[0]?.x ?? 0) > before, 'move');
  await page.fill('[data-id="1"] textarea', 'Love the grid');
  await page.keyboard.press('Escape');
  await until(() => board('Acme Web').items[0]?.note === 'Love the grid', 'note');
  await page.locator('[data-id="4"] .text').click();
  await page.keyboard.press('Backspace');
  await until(() => board('Acme Web').items.length === 3, 'delete');
  await page.keyboard.press('Meta+z');
  await until(() => board('Acme Web').items.length === 4, 'undo');
  await page.locator('[data-id="4"] .text').click();
  await page.keyboard.press('Backspace');
  await until(() => board('Acme Web').items.length === 3, 'delete again');
});

test('writes the overview and the list for Claude', async () => {
  await page.click('#tidy');
  await sleep(1800);
  const jpg = fs.readFileSync(path.join(root, 'Acme Web', 'overview.jpg'));
  assert.ok(jpg.length > 10_000);
  assert.match(fs.readFileSync(path.join(root, 'Acme Web', 'BOARD.md'), 'utf8'), /Love the grid/);
  const shots = process.env['SHOTS'];
  if (!shots) return;
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await sleep(400); // Colours fade between schemes.
    await page.screenshot({ path: path.join(shots, `canvas-${colorScheme}.png`) });
  }
  await widget.waitForSelector('body:not([data-state])');
  await widget.screenshot({ path: path.join(shots, 'widget.png'), omitBackground: true });
  await page.click('#new');
  await sleep(400);
  await page.screenshot({ path: path.join(shots, 'dialog.png') });
});
