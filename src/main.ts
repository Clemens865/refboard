import {
  app,
  BrowserWindow,
  clipboard,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  screen,
  shell,
  systemPreferences,
  Tray,
} from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { besideWidget, defaultSpot, snapToEdge, WIDGET } from './geometry.ts';
import { Ingest, type Added } from './ingest.ts';
import { OVERVIEW, Store } from './store.ts';
import { frontPage, run } from './system.ts';
import { Undo } from './undo.ts';
import type { AppState, DropPayload, ItemPatch, Point } from './types.ts';

const ROOT = process.env.REFBOARD_ROOT ?? path.join(os.homedir(), 'Refboard');
if (process.env.REFBOARD_USER_DATA) app.setPath('userData', process.env.REFBOARD_USER_DATA);

const KEYS = {
  paste: 'Control+Alt+V',
  screenshot: 'Control+Alt+S',
  page: 'Control+Alt+L',
  board: 'Control+Alt+B',
};
const DIST = import.meta.dirname;
const APP_URL = 'refboard://app/index.html';

protocol.registerSchemesAsPrivileged([
  { scheme: 'refboard', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let undo: Undo;
let win: BrowserWindow;
let toast: BrowserWindow;
let widget: BrowserWindow;
let tray: Tray;
let quitting = false;
let pinned = false;
let toastTimer: NodeJS.Timeout | undefined;
const exportTimers = new Map<string, NodeJS.Timeout>();

const store = new Store(ROOT);
const ingest = new Ingest(store, (board) => changed(board));

// --- State ---------------------------------------------------------------

const settingsFile = (): string => path.join(app.getPath('userData'), 'settings.json');

interface Settings {
  active?: string;
  /** Set once start at login has been switched on, so turning it off later sticks. */
  loginOffered?: boolean;
  widget?: Point;
  hideWidget?: boolean;
  canvas?: { width: number; height: number };
}

const readSettings = (): Settings => {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) as Settings;
  } catch {
    return {};
  }
};

const writeSettings = (patch: Settings): void => {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify({ ...readSettings(), ...patch }));
};

let activeName: string | undefined;

/** The current board. Falls back if it was renamed or deleted in Finder. */
const active = (): string => {
  activeName ??= readSettings().active;
  if (!activeName || !store.exists(activeName))
    activeName = store.list()[0] ?? store.create('Inbox');
  return activeName;
};

const setActive = (name: string): void => {
  if (!store.exists(name)) return;
  activeName = name;
  writeSettings({ active: name });
  pushState();
};

const state = (): AppState => {
  const name = active();
  return {
    boards: store.list(),
    active: name,
    board: store.load(name),
    pinned,
    open: win.isVisible(),
  };
};

const pushState = (): void => {
  if (win.isDestroyed()) return;
  for (const w of [win, widget]) if (!w.isDestroyed()) w.webContents.send('state', state());
};

const changed = (board: string): void => {
  pushState();
  scheduleExport(board);
};

// --- Overview image ------------------------------------------------------

const exportNow = (board: string): void => {
  clearTimeout(exportTimers.get(board));
  exportTimers.delete(board);
  if (!win.isDestroyed() && store.exists(board)) win.webContents.send('export', store.load(board));
};

const scheduleExport = (board: string): void => {
  clearTimeout(exportTimers.get(board));
  exportTimers.set(
    board,
    setTimeout(() => exportNow(board), 800),
  );
};

// --- Feedback ------------------------------------------------------------

const say = (title: string, detail = ''): void => {
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  toast.setPosition(workArea.x + workArea.width - 340, workArea.y + 12);
  toast.webContents.send('toast', { title, detail });
  toast.showInactive();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.hide(), 2600);
};

const report = (added: Added[]): void => {
  const [first] = added;
  if (!first) say('Nothing to add', 'Copy an image, file, link or text first');
  else say(`Added to ${first.board}`, added.length > 1 ? `${added.length} items` : first.label);
};

/** With quiet set, success is left to the floating icon and only problems get a message. */
const attempt = async (work: () => Promise<Added[]>, quiet = false): Promise<boolean> => {
  try {
    const added = await work();
    if (added.length) widget.webContents.send('added');
    if (!quiet || !added.length) report(added);
    return added.length > 0;
  } catch (error) {
    console.error(error);
    say('Could not add that', error instanceof Error ? error.message : String(error));
    return false;
  }
};

// --- Actions -------------------------------------------------------------

const paste = (): Promise<boolean> => attempt(() => ingest.addClipboard(active()));

const addPage = async (): Promise<void> => {
  const page = await frontPage();
  if ('url' in page) {
    await attempt(async () => [ingest.addLink(active(), page.url)]);
    return;
  }
  if (page.error === 'no-access')
    say('No access to the browser', 'Allow it in Privacy & Security > Automation');
  else say('No web page in front', 'Copy the link and press Control Option V instead');
};

const screenshot = async (): Promise<void> => {
  if (systemPreferences.getMediaAccessStatus('screen') === 'denied') {
    // Asking once makes macOS list Refboard in the settings pane.
    say('Screen Recording is off', 'Turn on Refboard in the settings, then reopen it');
    await run('/usr/sbin/screencapture', ['-x', '-R0,0,1,1', '/dev/null']).catch(() => undefined);
    await shell.openExternal(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
    );
    return;
  }
  const board = active();
  const file = path.join(os.tmpdir(), `refboard-shot-${process.pid}-${Date.now()}.png`);
  const wasVisible = win.isVisible() && !win.isFocused() && pinned;
  if (wasVisible) win.hide();
  widget.hide(); // Never part of the picture.
  // Looked up while the user is still drawing the selection, so it costs no time.
  const [page] = await Promise.all([
    frontPage(),
    run('/usr/sbin/screencapture', ['-i', '-x', file]).catch(() => undefined),
  ]);
  if (wasVisible) win.showInactive();
  showWidget();
  if (!fs.existsSync(file)) return; // Cancelled with Escape.
  const source = 'url' in page ? page.url : undefined;
  const title = source ? new URL(source).hostname.replace(/^www\./, '') : 'screenshot';
  await attempt(async () => [
    await ingest.addFile(board, file, { title, ...(source && { source }) }),
  ]);
  fs.rmSync(file, { force: true });
};

const showWidget = (): void => {
  if (readSettings().hideWidget) widget.hide();
  else widget.showInactive();
};

const areaAt = (at: Point): Electron.Rectangle => screen.getDisplayNearestPoint(at).workArea;

/** Also brings the icon back if its screen was unplugged. */
const placeWidget = (): void => {
  const saved = readSettings().widget;
  const spot = saved
    ? snapToEdge(saved, areaAt(saved))
    : defaultSpot(screen.getPrimaryDisplay().workArea);
  widget.setPosition(spot.x, spot.y);
};

let grabbed: Point = { x: 0, y: 0 };

const moveWidget = (phase: 'start' | 'move' | 'end'): void => {
  const cursor = screen.getCursorScreenPoint();
  const { x, y } = widget.getBounds();
  if (phase === 'start') grabbed = { x: cursor.x - x, y: cursor.y - y };
  else if (phase === 'move') widget.setPosition(cursor.x - grabbed.x, cursor.y - grabbed.y);
  else {
    const spot = snapToEdge({ x, y }, areaAt({ x: x + WIDGET / 2, y: y + WIDGET / 2 }));
    widget.setPosition(spot.x, spot.y, true);
    writeSettings({ widget: spot });
  }
};

const showBoard = (): void => {
  if (!win.isVisible()) {
    const { x, y } = widget.getBounds();
    const size = readSettings().canvas ?? { width: 760, height: 520 };
    win.setBounds(besideWidget({ x, y }, size, areaAt({ x, y })));
  }
  win.show();
  win.focus();
};

const toggleBoard = (): void => {
  if (win.isVisible() && win.isFocused()) win.hide();
  else showBoard();
};

const setPinned = (value: boolean): void => {
  pinned = value;
  win.setAlwaysOnTop(value, 'floating');
  pushState();
};

const copyPath = async (): Promise<void> => {
  await clipboard.writeText(store.dir(active()));
  say('Folder path copied', 'Paste it into Claude');
};

const reveal = (): Promise<string> => shell.openPath(store.dir(active()));

// --- Tray and menus ------------------------------------------------------

const trayMenu = (): Menu =>
  Menu.buildFromTemplate([
    { label: 'Open canvas', accelerator: KEYS.board, click: showBoard },
    { type: 'separator' },
    { label: 'Add from clipboard', accelerator: KEYS.paste, click: () => void paste() },
    { label: 'Add screenshot', accelerator: KEYS.screenshot, click: () => void screenshot() },
    { label: 'Add current web page', accelerator: KEYS.page, click: () => void addPage() },
    { type: 'separator' },
    {
      label: `Board: ${active()}`,
      submenu: store.list().map((name) => ({
        label: name,
        type: 'radio' as const,
        checked: name === active(),
        click: () => setActive(name),
      })),
    },
    {
      label: 'New board…',
      click: () => {
        showBoard();
        win.webContents.send('new-board');
      },
    },
    { label: 'Copy folder path', click: () => void copyPath() },
    { label: 'Show folder in Finder', click: () => void reveal() },
    { type: 'separator' },
    {
      label: 'Start at login',
      type: 'checkbox',
      checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
    },
    {
      label: 'Show floating icon',
      type: 'checkbox',
      checked: !readSettings().hideWidget,
      click: (item) => {
        writeSettings({ hideWidget: !item.checked });
        showWidget();
      },
    },
    { label: 'Quit Refboard', click: () => app.quit() },
  ]);

const createTray = (): void => {
  const icon = nativeImage.createFromPath(path.join(DIST, 'trayTemplate.png'));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip('Refboard');
  const open = (): void => tray.popUpContextMenu(trayMenu());
  tray.on('click', open);
  tray.on('right-click', open);
  tray.on(
    'drop-files',
    (_event, paths) => void attempt(() => ingest.addDrop(active(), { paths, blobs: [] })),
  );
  tray.on(
    'drop-text',
    (_event, text) => void attempt(() => ingest.addDrop(active(), { paths: [], blobs: [], text })),
  );
};

const createAppMenu = (): void =>
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      {
        label: 'Window',
        submenu: [
          { label: 'Close', accelerator: 'Command+W', click: () => win.hide() },
          { role: 'minimize' },
          ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' as const }]),
        ],
      },
    ]),
  );

// --- Windows -------------------------------------------------------------

const webPreferences = {
  preload: path.join(DIST, 'preload.cjs'),
  sandbox: true,
  contextIsolation: true,
  // The hidden canvas still renders overview.jpg.
  backgroundThrottling: false,
};

const createWindows = async (): Promise<void> => {
  win = new BrowserWindow({
    show: false,
    width: 760,
    height: 520,
    minWidth: 620,
    minHeight: 360,
    title: 'Refboard',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 24, y: 25 },
    vibrancy: 'under-window',
    visualEffectState: 'active',
    backgroundColor: '#00000000',
    webPreferences,
  });
  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });
  win.on('show', pushState);
  win.on('hide', pushState);
  win.on('resized', () => {
    const { width, height } = win.getBounds();
    writeSettings({ canvas: { width, height } });
  });
  widget = new BrowserWindow({
    show: false,
    type: 'panel', // Clicking it never takes focus from the app you are in.
    width: WIDGET,
    height: WIDGET,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    acceptFirstMouse: true,
    title: 'Refboard icon',
    webPreferences,
  });
  widget.setAlwaysOnTop(true, 'floating');
  widget.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  widget.on('close', (event) => {
    if (!quitting) event.preventDefault();
  });
  toast = new BrowserWindow({
    show: false,
    width: 328,
    height: 76,
    frame: false,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    vibrancy: 'hud',
    visualEffectState: 'active',
    webPreferences,
  });
  toast.setIgnoreMouseEvents(true);
  toast.setAlwaysOnTop(true, 'screen-saver');
  toast.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  for (const w of [win, toast, widget]) {
    w.webContents.on('will-navigate', (event) => event.preventDefault());
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  }
  await Promise.all([
    win.loadURL(APP_URL),
    widget.loadURL('refboard://app/widget.html'),
    toast.loadURL('refboard://app/toast.html'),
  ]);
};

/** refboard://app/<asset> serves the interface, refboard://app/board/<name>/<file> the images. */
const serve = (request: Request): Promise<Response> | Response => {
  try {
    const parts = new URL(request.url).pathname.split('/').slice(1).map(decodeURIComponent);
    const file =
      parts[0] === 'board'
        ? store.file(parts[1] ?? '', parts.slice(2).join('/'))
        : path.join(DIST, path.basename(parts.join('/')));
    return net.fetch(pathToFileURL(file).href);
  } catch {
    return new Response('Not found', { status: 404 });
  }
};

// --- Messages from the canvas -------------------------------------------

const handle = <A extends unknown[]>(name: string, work: (...args: A) => unknown): void =>
  ipcMain.handle(name, (_event, ...args) => work(...(args as A)));

const registerHandlers = (): void => {
  handle('get-state', state);
  handle('create-board', (name: string) => {
    try {
      const made = store.create(name);
      setActive(made);
      scheduleExport(made);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });
  handle('select-board', setActive);
  handle('patch-items', (board: string, patches: ItemPatch[]) => {
    undo.patch(board, patches);
    changed(board);
  });
  handle('remove-items', (board: string, ids: number[]) => {
    undo.remove(board, ids);
    changed(board);
  });
  handle('open-item', async (board: string, id: number) => {
    const item = store.load(board).items.find((i) => i.id === id);
    if (!item) return;
    const file = item.original ?? item.images[0];
    if (item.kind === 'link' && item.source && /^https?:/.test(item.source))
      await shell.openExternal(item.source);
    else if (file) await shell.openPath(store.file(board, file));
  });
  handle('retry-item', (board: string, id: number) => {
    const item = store.load(board).items.find((i) => i.id === id);
    if (item?.source) void ingest.capture(board, id, item.source);
  });
  handle('tidy', (board: string) => {
    undo.tidy(board);
    changed(board);
  });
  handle('undo', () => {
    const board = undo.undo();
    if (board) changed(board);
  });
  handle('paste', paste);
  handle('screenshot', screenshot);
  handle('add-text', (text: string) => {
    ingest.addText(active(), text);
  });
  handle('drop', (payload: DropPayload) => attempt(() => ingest.addDrop(active(), payload), true));
  handle('toggle-board', () => (win.isVisible() ? win.hide() : showBoard()));
  handle('widget-menu', () => trayMenu().popup({ window: widget }));
  handle('move-widget', moveWidget);
  handle('reveal', reveal);
  handle('copy-path', copyPath);
  handle('set-pinned', setPinned);
  ipcMain.on('exported', (_event, board: string, data: Uint8Array | null) => {
    if (data && store.exists(board)) fs.writeFileSync(store.file(board, OVERVIEW), data);
  });
};

/** A capture cut off by quitting would otherwise show as loading forever. */
const releaseStuckCaptures = (): void => {
  for (const board of store.list()) {
    const stuck = store.load(board).items.filter((i) => i.status === 'capturing');
    if (stuck.length)
      store.patch(
        board,
        stuck.map(({ id }) => ({ id, status: 'failed' as const })),
      );
  }
};

// --- Start ---------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.dock?.hide();
  app.on('second-instance', showBoard);
  app.on('activate', showBoard);
  app.on('before-quit', () => (quitting = true));
  app.on('window-all-closed', () => undefined);
  let flushed = false;
  app.on('will-quit', (event) => {
    globalShortcut.unregisterAll();
    if (flushed || !undo) return;
    event.preventDefault();
    flushed = true;
    void undo
      .flush()
      .catch(console.error)
      .finally(() => app.exit()); // quit() is ignored while already quitting.
  });
  void app.whenReady().then(async () => {
    protocol.handle('refboard', serve);
    releaseStuckCaptures();
    undo = new Undo(store, path.join(app.getPath('userData'), 'deleted'), (file) =>
      shell.trashItem(file),
    );
    await undo.flush().catch(console.error); // Left over if the app was killed.
    registerHandlers();
    createAppMenu();
    await createWindows();
    createTray();
    placeWidget();
    showWidget();
    pushState();
    screen.on('display-removed', placeWidget);
    screen.on('display-metrics-changed', placeWidget);
    const taken = [
      globalShortcut.register(KEYS.paste, () => void paste()),
      globalShortcut.register(KEYS.screenshot, () => void screenshot()),
      globalShortcut.register(KEYS.page, () => void addPage()),
      globalShortcut.register(KEYS.board, toggleBoard),
    ].includes(false);
    if (taken) say('A shortcut is taken', 'Another app uses it. The menu bar icon still works');
    scheduleExport(active());
    // Always starts silently: the menu bar icon is the only thing that appears.
    if (app.isPackaged && !process.env.REFBOARD_ROOT && !readSettings().loginOffered) {
      app.setLoginItemSettings({ openAtLogin: true });
      writeSettings({ loginOffered: true });
    }
  });
}
