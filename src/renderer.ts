import { readDrag } from './drop.ts';
import { imageUrl, renderOverview } from './overview.ts';
import type { AppState, Item, Point, RefboardApi } from './types.ts';

declare global {
  interface Window {
    refboard: RefboardApi;
  }
}

const api = window.refboard;
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
};
const view = $('view');
const world = $('world');
const boards = $<HTMLSelectElement>('boards');
const dialog = $<HTMLDialogElement>('dialog');
const nameInput = $<HTMLInputElement>('name');

/** Space taken by the floating toolbar. */
const TOP = 68;

let app: AppState;
let camera = { x: 40, y: 40, zoom: 1 };
let shownBoard = '';
let knownIds = new Set<number>();
let busy = false; // Dragging or typing: incoming state waits until it is over.
const selected = new Set<number>();
const nodes = new Map<number, { element: HTMLElement; key: string }>();

const make = (tag: string, className: string, text = ''): HTMLElement => {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
};

// --- Camera --------------------------------------------------------------

const applyCamera = (): void => {
  world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`;
  world.style.setProperty('--zoom', String(camera.zoom));
};

const toWorld = (clientX: number, clientY: number): Point => {
  const box = view.getBoundingClientRect();
  return {
    x: Math.round((clientX - box.left - camera.x) / camera.zoom),
    y: Math.round((clientY - box.top - camera.y) / camera.zoom),
  };
};

const fit = (): void => {
  const { items } = app.board;
  if (!items.length) {
    camera = { x: 40, y: TOP + 20, zoom: 1 };
    return applyCamera();
  }
  const left = Math.min(...items.map((i) => i.x));
  const top = Math.min(...items.map((i) => i.y));
  const width = Math.max(...items.map((i) => i.x + i.w)) - left;
  const height = Math.max(...items.map((i) => i.y + i.h + 44)) - top;
  const { clientWidth, clientHeight } = view;
  const zoom = Math.max(
    0.08,
    Math.min(1, (clientWidth - 80) / width, (clientHeight - TOP - 40) / height),
  );
  camera = {
    zoom,
    x: (clientWidth - width * zoom) / 2 - left * zoom,
    y: TOP + (clientHeight - TOP - 20 - height * zoom) / 2 - top * zoom,
  };
  applyCamera();
};

const isVisible = (item: Item): boolean => {
  const x = item.x * camera.zoom + camera.x;
  const y = item.y * camera.zoom + camera.y;
  return (
    x < view.clientWidth &&
    y < view.clientHeight - 40 &&
    x + item.w * camera.zoom > 0 &&
    y + item.h * camera.zoom > 0
  );
};

view.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      const box = view.getBoundingClientRect();
      const px = event.clientX - box.left;
      const py = event.clientY - box.top;
      const zoom = Math.min(4, Math.max(0.08, camera.zoom * Math.exp(-event.deltaY * 0.01)));
      const ratio = zoom / camera.zoom;
      camera = { zoom, x: px - (px - camera.x) * ratio, y: py - (py - camera.y) * ratio };
    } else {
      camera.x -= event.deltaX;
      camera.y -= event.deltaY;
    }
    applyCamera();
  },
  { passive: false },
);

// --- Items ---------------------------------------------------------------

const editor = (item: Item, placeholder: string): HTMLTextAreaElement => {
  const area = document.createElement('textarea');
  area.value = item.note ?? '';
  area.placeholder = placeholder;
  area.setAttribute('aria-label', placeholder);
  const board = app.active;
  area.addEventListener('focus', () => (busy = true));
  area.addEventListener('blur', () => {
    busy = false;
    const note = area.value.trim();
    if (note !== (item.note ?? '')) void api.patchItems(board, [{ id: item.id, note }]);
    else render();
  });
  area.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape' || (event.key === 'Enter' && event.metaKey)) area.blur();
  });
  return area;
};

const fillFrame = (frame: HTMLElement, item: Item): void => {
  if (item.kind === 'note') {
    frame.append(make('div', 'text', item.note || 'Double-click to write'));
    return;
  }
  if (item.images.length) {
    frame.classList.toggle('single', item.images.length === 1);
    for (const file of item.images) {
      const image = document.createElement('img');
      image.src = imageUrl(app.active, file);
      image.alt = item.title;
      frame.append(image);
    }
    return;
  }
  const status = make('div', 'status');
  if (item.status === 'capturing') status.append(make('span', '', `Capturing ${item.title}…`));
  else if (item.status === 'failed') {
    status.append(make('span', '', `Could not capture ${item.title}. The link is saved.`));
    const retry = make('button', '', 'Try again');
    retry.addEventListener('click', () => void api.retryItem(app.active, item.id));
    status.append(retry);
  } else status.append(make('span', '', item.original ?? item.title));
  frame.append(status);
};

const build = (item: Item, isSelected: boolean): HTMLElement => {
  const element = make('div', `item${isSelected ? ' selected' : ''}`);
  element.dataset['id'] = String(item.id);
  const frame = make('div', 'frame');
  fillFrame(frame, item);
  const caption = make('div', 'caption');
  const line = make('div', 'line');
  line.append(
    make('b', '', String(item.id).padStart(3, '0')),
    make('span', 'name', item.kind === 'note' ? '' : item.title),
  );
  caption.append(line);
  const alone = isSelected && selected.size === 1;
  if (item.kind !== 'note') {
    if (alone) caption.append(editor(item, 'What do you like about this?'));
    else if (item.note) caption.append(make('div', 'remark', item.note));
  }
  element.append(frame, caption);
  if (alone) element.append(make('div', 'grip'));
  return element;
};

const place = (element: HTMLElement, item: Item): void => {
  Object.assign(element.style, {
    left: `${item.x}px`,
    top: `${item.y}px`,
    width: `${item.w}px`,
    height: `${item.h}px`,
    zIndex: String(item.z),
  });
};

const render = (): void => {
  if (busy) return;
  const { items } = app.board;
  const ids = new Set(items.map((i) => i.id));
  for (const id of selected) if (!ids.has(id)) selected.delete(id);
  for (const [id, { element }] of nodes)
    if (!ids.has(id)) {
      element.remove();
      nodes.delete(id);
    }
  for (const item of items) {
    const isSelected = selected.has(item.id);
    const { kind, images, title, note, status } = item;
    const key = JSON.stringify([
      kind,
      images,
      title,
      note,
      status,
      isSelected,
      isSelected && selected.size === 1,
    ]);
    let node = nodes.get(item.id);
    if (node?.key !== key) {
      const element = build(item, isSelected);
      if (node) node.element.replaceWith(element);
      else world.append(element);
      node = { element, key };
      nodes.set(item.id, node);
    }
    place(node.element, item);
  }
  $('empty').hidden = items.length > 0;
};

const itemAt = (target: EventTarget | null): Item | undefined => {
  const element = (target as HTMLElement | null)?.closest<HTMLElement>('.item');
  return app.board.items.find((i) => i.id === Number(element?.dataset['id']));
};

const editNote = (item: Item): void => {
  const frame = nodes.get(item.id)?.element.querySelector('.frame');
  const area = editor(item, 'Write a note');
  // Forces a rebuild once editing ends, even if the text did not change.
  const node = nodes.get(item.id);
  if (node) node.key = '';
  frame?.replaceChildren(area);
  area.focus();
};

view.addEventListener('pointerdown', (event) => {
  const target = event.target as HTMLElement;
  if (target.closest('textarea, button') || event.button !== 0) return;
  event.preventDefault();
  (document.activeElement as HTMLElement | null)?.blur();
  view.focus();
  const item = itemAt(target);
  const start = { x: event.clientX, y: event.clientY };
  const from = { ...camera };
  const resizing = target.classList.contains('grip');

  if (item && event.shiftKey) {
    if (!selected.delete(item.id)) selected.add(item.id);
  } else if (!item) selected.clear();
  else if (!selected.has(item.id)) {
    selected.clear();
    selected.add(item.id);
  }
  render();

  const moving = app.board.items.filter((i) => selected.has(i.id)).map((i) => ({ ...i }));
  let next = moving;
  let moved = false;
  busy = true;
  view.setPointerCapture(event.pointerId);
  if (!item) view.classList.add('panning');

  const move = (e: PointerEvent): void => {
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true;
    if (!item) {
      camera = { ...camera, x: from.x + dx, y: from.y + dy };
      return applyCamera();
    }
    const wx = dx / camera.zoom;
    const wy = dy / camera.zoom;
    next = moving.map((i) => {
      if (!resizing) return { ...i, x: Math.round(i.x + wx), y: Math.round(i.y + wy) };
      const w = Math.max(100, Math.round(i.w + wx));
      const h = i.kind === 'note' ? Math.max(60, i.h + wy) : (i.h / i.w) * w;
      return { ...i, w, h: Math.round(h) };
    });
    for (const i of next) {
      const node = nodes.get(i.id);
      if (node) place(node.element, i);
    }
  };
  const end = (): void => {
    view.removeEventListener('pointermove', move);
    view.removeEventListener('pointerup', end);
    view.removeEventListener('pointercancel', end);
    view.classList.remove('panning');
    busy = false;
    if (!item || !moved) return render();
    const top = Math.max(...app.board.items.map((i) => i.z));
    const patches = next.map(({ id, x, y, w, h }, n) => ({
      id,
      x,
      y,
      z: top + 1 + n,
      // Left out when only moving, so a capture finishing meanwhile keeps its height.
      ...(resizing && { w, h }),
    }));
    void api.patchItems(app.active, patches);
  };
  view.addEventListener('pointermove', move);
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
});

view.addEventListener('dblclick', (event) => {
  if ((event.target as HTMLElement).closest('textarea, button')) return;
  const item = itemAt(event.target);
  if (item?.kind === 'note') editNote(item);
  else if (item) void api.openItem(app.active, item.id);
});

// --- Keyboard, paste and drop -------------------------------------------

const isTyping = (): boolean => !!document.activeElement?.matches('textarea, input');

window.addEventListener('keydown', (event) => {
  if (isTyping() || dialog.open) return;
  if ((event.key === 'Backspace' || event.key === 'Delete') && selected.size) {
    void api.removeItems(app.active, [...selected]);
    selected.clear();
  } else if (event.key === 'z' && event.metaKey && !event.shiftKey) {
    event.preventDefault();
    void api.undo();
  } else if (event.key === 'a' && event.metaKey) {
    event.preventDefault();
    app.board.items.forEach((i) => selected.add(i.id));
    render();
  } else if (event.key === 'Escape') {
    selected.clear();
    render();
  } else if (event.key === '0' && event.metaKey) fit();
});

document.addEventListener('paste', (event) => {
  if (isTyping()) return;
  event.preventDefault();
  void api.paste();
});

window.addEventListener('dragover', (event) => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  view.classList.add('over');
});
window.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) view.classList.remove('over');
});
window.addEventListener('drop', (event) => {
  event.preventDefault();
  view.classList.remove('over');
  const data = event.dataTransfer;
  if (!data) return;
  void api.drop([...data.files], {
    ...readDrag(data),
    at: toWorld(event.clientX, event.clientY),
  });
});

// --- Toolbar -------------------------------------------------------------

const askName = (): void => {
  nameInput.value = '';
  $('error').textContent = '';
  if (!dialog.open) dialog.showModal();
  nameInput.focus();
};

dialog.querySelector('form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const problem = await api.createBoard(nameInput.value);
  if (problem) $('error').textContent = 'Enter a name for the board';
  else dialog.close();
});

$('cancel').addEventListener('click', () => dialog.close());
$('new').addEventListener('click', askName);
window.addEventListener('new-board', askName);
boards.addEventListener('change', () => void api.selectBoard(boards.value));
$('note').addEventListener('click', () => void api.addText('New note'));
$('shot').addEventListener('click', () => void api.screenshot());
$('tidy').addEventListener('click', async () => {
  await api.tidy(app.active);
  fit();
});
$('fit').addEventListener('click', fit);
$('pin').addEventListener('click', () => void api.setPinned(!app.pinned));
$('reveal').addEventListener('click', () => void api.revealBoard());
$('copy').addEventListener('click', () => void api.copyPath());

// --- State ---------------------------------------------------------------

const update = (next: AppState): void => {
  app = next;
  boards.replaceChildren(...app.boards.map((b) => new Option(b, b, false, b === app.active)));
  $('pin').setAttribute('aria-pressed', String(app.pinned));
  const switched = shownBoard !== app.active;
  if (switched) {
    (document.activeElement as HTMLElement | null)?.blur();
    selected.clear();
    nodes.clear();
    world.replaceChildren();
    shownBoard = app.active;
  }
  const added = app.board.items.filter((i) => !knownIds.has(i.id));
  knownIds = new Set(app.board.items.map((i) => i.id));
  render();
  if (switched || added.some((i) => !isVisible(i))) fit();
};

api.onState(update);
api.onExport(renderOverview);
void api.getState().then(update);
