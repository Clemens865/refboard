import type { Board, Item } from './types.ts';

const MAX_SIDE = 4000;
const MARGIN = 48;
const CAPTION = 44;

export const imageUrl = (board: string, file: string): string =>
  `refboard://app/board/${encodeURIComponent(board)}/${encodeURIComponent(file)}`;

const load = (src: string): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });

const wrap = (ctx: CanvasRenderingContext2D, text: string, width: number): string[] =>
  text.split('\n').flatMap((paragraph) => {
    const lines: string[] = [];
    let line = '';
    for (const word of paragraph.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    return [...lines, line];
  });

const drawItem = async (
  ctx: CanvasRenderingContext2D,
  board: string,
  item: Item,
): Promise<void> => {
  const { x, y, w, h } = item;
  ctx.save();
  ctx.fillStyle = '#fff';
  ctx.fillRect(x, y, w, h);
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = '#0f3438';
  if (item.images.length) {
    let top = y;
    // One at a time keeps memory flat on boards full of long pages.
    for (const file of item.images) {
      const image = await load(imageUrl(board, file));
      if (!image) continue;
      const single = item.images.length === 1;
      const scale = single
        ? Math.min(w / image.naturalWidth, h / image.naturalHeight)
        : w / image.naturalWidth;
      const dw = image.naturalWidth * scale;
      const dh = image.naturalHeight * scale;
      ctx.drawImage(image, x + (w - dw) / 2, single ? y + (h - dh) / 2 : top, dw, dh);
      top += dh;
    }
  } else {
    ctx.font = '16px -apple-system, sans-serif';
    const text = item.kind === 'note' ? (item.note ?? '') : (item.source ?? item.original ?? '');
    wrap(ctx, text, w - 40).forEach((line, i) => ctx.fillText(line, x + 20, y + 34 + i * 24));
  }
  ctx.restore();
  ctx.fillStyle = '#17777d';
  ctx.font = 'bold 20px -apple-system, sans-serif';
  ctx.fillText(String(item.id).padStart(3, '0'), x, y + h + 24);
  ctx.fillStyle = '#0f3438';
  ctx.font = '15px -apple-system, sans-serif';
  const remark = item.kind === 'note' ? '' : item.note?.split('\n')[0] || item.title;
  let label = remark;
  while (label && ctx.measureText(label).width > w - 50) label = label.slice(0, -1);
  ctx.fillText(label, x + 48, y + h + 23);
};

/** Draws the whole board, whatever the window currently shows. */
export const renderOverview = async (board: Board): Promise<Uint8Array | null> => {
  const items = [...board.items].sort((a, b) => a.z - b.z);
  const left = Math.min(0, ...items.map((i) => i.x)) - MARGIN;
  const top = Math.min(0, ...items.map((i) => i.y)) - MARGIN;
  const width = Math.max(400, ...items.map((i) => i.x + i.w)) + MARGIN - left;
  const height = Math.max(300, ...items.map((i) => i.y + i.h + CAPTION)) + MARGIN - top;
  const scale = Math.min(2, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#e3f1f0';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.translate(-left, -top);
  for (const item of items) await drawItem(ctx, board.name, item);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.88));
  return blob && new Uint8Array(await blob.arrayBuffer());
};
