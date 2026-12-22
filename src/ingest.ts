import { clipboard, type ClipboardItem } from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { capturePage } from './capture.ts';
import { COLUMN_WIDTH, pad, parseUrl, slugify, type Store } from './store.ts';
import { imageRatio, quickLook, toPng } from './system.ts';
import type { DropPayload, Point } from './types.ts';

/** Formats Claude can open as they are. Everything else also gets a PNG next to it. */
const READABLE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);
const CONVERTIBLE = new Set(['.heic', '.heif', '.avif', '.tif', '.tiff', '.bmp']);
const MAX_DOWNLOAD = 50 * 1024 * 1024;
const MIME_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
};

export interface Added {
  board: string;
  id: number;
  label: string;
}

const hostOf = (url: string): string => new URL(url).hostname.replace(/^www\./, '');

export class Ingest {
  readonly store: Store;
  readonly changed: (board: string) => void;

  constructor(store: Store, changed: (board: string) => void) {
    this.store = store;
    this.changed = changed;
  }

  async addFile(
    board: string,
    from: string,
    opts: { source?: string; title?: string; at?: Point } = {},
  ): Promise<Added> {
    if (!(await fs.stat(from)).isFile()) throw new Error('Folders cannot be added');
    const { ext, name: base } = path.parse(from);
    const title = opts.title ?? base;
    const id = this.store.reserveId(board);
    const stem = `${pad(id)}-${slugify(title)}`;
    const kept = `${stem}${ext.toLowerCase()}`;
    await fs.copyFile(from, this.store.file(board, kept), fs.constants.COPYFILE_EXCL);

    let images: string[] = [];
    let original: string | undefined;
    if (READABLE.has(ext.toLowerCase())) {
      images = [kept];
    } else {
      original = kept;
      const preview = `${stem}-preview.png`;
      const target = this.store.file(board, preview);
      const converted = CONVERTIBLE.has(ext.toLowerCase())
        ? await toPng(from, target).then(
            () => true,
            () => false,
          )
        : await quickLook(from, target);
      if (converted) images = [preview];
    }
    const ratio = images[0] ? await imageRatio(this.store.file(board, images[0])) : 0.4;
    const kind = original && !CONVERTIBLE.has(ext.toLowerCase()) ? 'file' : 'image';
    this.store.add(
      board,
      { id, kind, title, images, original, source: opts.source },
      ratio ?? 0.75,
      opts.at,
    );
    this.changed(board);
    return { board, id, label: title };
  }

  async addBytes(
    board: string,
    data: Uint8Array,
    ext: string,
    opts: { source?: string; title?: string; at?: Point } = {},
  ): Promise<Added> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'refboard-'));
    try {
      const file = path.join(dir, `image${ext}`);
      await fs.writeFile(file, data);
      const title = opts.title ?? (opts.source ? hostOf(opts.source) : 'image');
      return await this.addFile(board, file, { ...opts, title });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  addNote(board: string, text: string, at?: Point): Added {
    const id = this.store.reserveId(board);
    const lines = text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 38)), 0);
    const h = Math.min(640, Math.max(120, 40 + lines * 24));
    this.store.add(board, { id, kind: 'note', title: '', note: text, h }, undefined, at);
    this.changed(board);
    return { board, id, label: 'Note' };
  }

  /** Returns as soon as the link is saved; the screenshots follow in the background. */
  addLink(board: string, url: string, at?: Point): Added {
    const id = this.store.reserveId(board);
    const host = hostOf(url);
    this.store.add(
      board,
      { id, kind: 'link', title: host, source: url, status: 'capturing' },
      0.75,
      at,
    );
    this.changed(board);
    void this.capture(board, id, url);
    return { board, id, label: host };
  }

  async capture(board: string, id: number, url: string): Promise<void> {
    try {
      this.store.patch(board, [{ id, status: 'capturing' }]);
      this.changed(board);
      const { title, screens, style } = await capturePage(url);
      const item = this.store.load(board).items.find((i) => i.id === id);
      if (!item) return;
      const stem = `${pad(id)}-${slugify(hostOf(url))}`;
      const images = screens.map((_, i) => `${stem}-${i + 1}.jpg`);
      await Promise.all(
        screens.map((data, i) => fs.writeFile(this.store.file(board, images[i] as string), data)),
      );
      const ratios = await Promise.all(images.map((f) => imageRatio(this.store.file(board, f))));
      const ratio = ratios.reduce<number>((sum, r) => sum + (r ?? 0.75), 0);
      const w = item.w || COLUMN_WIDTH;
      const patch = { id, images, style, title: title || hostOf(url), h: Math.round(w * ratio) };
      this.store.patch(board, [{ ...patch, status: undefined }]);
    } catch (error) {
      console.error('Capture failed:', error);
      if (this.store.exists(board)) this.store.patch(board, [{ id, status: 'failed' }]);
    }
    if (this.store.exists(board)) this.changed(board);
  }

  addText(board: string, text: string, at?: Point): Added | null {
    const url = parseUrl(text);
    if (url) return this.addLink(board, url, at);
    return text.trim() ? this.addNote(board, text.trim(), at) : null;
  }

  async addClipboard(board: string): Promise<Added[]> {
    const items = await clipboard.read();
    const read = async (match: (type: string) => boolean): Promise<Blob | null> => {
      for (const item of items) {
        const type = item.types.find(match);
        if (type) return (await item.getType(type)) as Blob;
      }
      return null;
    };
    const text = async (match: (type: string) => boolean): Promise<string> =>
      (await (await read(match))?.text()) ?? '';

    const paths = await copiedFiles(items, text);
    if (paths.length) {
      const added: Added[] = [];
      for (const file of paths) added.push(await this.addFile(board, file));
      return added;
    }
    const image = await read((t) => t === 'image/png' || t === 'image/jpeg');
    if (image) {
      const source = parseUrl(await text((t) => t.includes('org.chromium.source-url')));
      const data = new Uint8Array(await image.arrayBuffer());
      const ext = MIME_EXT[image.type] ?? '.png';
      return [await this.addBytes(board, data, ext, source ? { source } : {})];
    }
    const added = this.addText(board, await clipboard.readText());
    return added ? [added] : [];
  }

  async addDrop(board: string, drop: DropPayload): Promise<Added[]> {
    const source = drop.url ? parseUrl(drop.url) : null;
    const added: Added[] = [];
    const spot = (): { at?: Point; source?: string } => {
      const shift = added.length * 32;
      const at = drop.at && { x: drop.at.x + shift, y: drop.at.y + shift };
      return { ...(at && { at }), ...(source && { source }) };
    };
    for (const file of drop.paths) added.push(await this.addFile(board, file, spot()));
    for (const { name, data } of drop.blobs) {
      const { name: title, ext } = path.parse(name);
      added.push(await this.addBytes(board, data, ext || '.png', { ...spot(), title }));
    }
    if (added.length) return added;

    const src = /<img[^>]+src=["']([^"']+)["']/i.exec(drop.html ?? '')?.[1];
    if (src) {
      const found = await downloadImage(src.replaceAll('&amp;', '&'));
      if (found) return [await this.addBytes(board, found.data, found.ext, spot())];
    }
    const one = this.addText(board, source ?? drop.text ?? '', drop.at);
    return one ? [one] : [];
  }
}

const copiedFiles = async (
  items: ClipboardItem[],
  text: (match: (type: string) => boolean) => Promise<string>,
): Promise<string[]> => {
  if (!items.length) return [];
  const plist = await text((t) => t.includes('NSFilenamesPboardType'));
  const listed = [...plist.matchAll(/<string>([^<]+)<\/string>/g)].map((m) =>
    (m[1] as string).replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'),
  );
  if (listed.length) return listed;
  const url = (await text((t) => t.includes('public.file-url'))).replace(/\0/g, '').trim();
  return url.startsWith('file:') ? [fileURLToPath(url)] : [];
};

const downloadImage = async (src: string): Promise<{ data: Uint8Array; ext: string } | null> => {
  if (!/^(https?:|data:image\/)/i.test(src)) return null;
  try {
    const response = await fetch(src, { signal: AbortSignal.timeout(20_000) });
    const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    const ext = MIME_EXT[type];
    if (!response.ok || !ext) return null;
    if (Number(response.headers.get('content-length')) > MAX_DOWNLOAD) return null;
    return { data: new Uint8Array(await response.arrayBuffer()), ext };
  } catch {
    return null;
  }
};
