import { readDrag } from './drop.ts';

const api = window.refboard;
const tile = document.getElementById('tile') as HTMLButtonElement;
const eye = document.getElementById('eye') as HTMLButtonElement;
const { body } = document;
let settle: ReturnType<typeof setTimeout> | undefined;

const show = (state: 'done' | 'failed'): void => {
  clearTimeout(settle);
  body.dataset['state'] = state;
  settle = setTimeout(() => delete body.dataset['state'], 1300);
};

eye.addEventListener('click', () => void api.toggleBoard());
tile.addEventListener('contextmenu', () => void api.widgetMenu());

// A press that travels moves the icon; one that does not opens the quick menu.
tile.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  const start = { x: event.screenX, y: event.screenY };
  let moving = false;
  tile.setPointerCapture(event.pointerId);
  const move = (e: PointerEvent): void => {
    if (!moving && Math.hypot(e.screenX - start.x, e.screenY - start.y) < 4) return;
    if (!moving) void api.moveWidget('start');
    moving = true;
    void api.moveWidget('move');
  };
  const end = (): void => {
    tile.removeEventListener('pointermove', move);
    tile.removeEventListener('pointerup', end);
    tile.removeEventListener('pointercancel', end);
    void (moving ? api.moveWidget('end') : api.widgetMenu());
  };
  tile.addEventListener('pointermove', move);
  tile.addEventListener('pointerup', end);
  tile.addEventListener('pointercancel', end);
});
tile.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') void api.widgetMenu();
});

window.addEventListener('dragover', (event) => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  body.classList.add('over');
});
window.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) body.classList.remove('over');
});
window.addEventListener('drop', async (event) => {
  event.preventDefault();
  body.classList.remove('over');
  if (!event.dataTransfer) return;
  const { files } = event.dataTransfer;
  show((await api.drop([...files], readDrag(event.dataTransfer))) ? 'done' : 'failed');
});

window.addEventListener('added', () => show('done'));
api.onState((state) => {
  tile.title = `Drop here to add to ${state.active}`;
  body.classList.toggle('open', state.open);
  eye.setAttribute('aria-pressed', String(state.open));
});
