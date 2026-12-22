import fs from 'node:fs';
import path from 'node:path';
import { styleToMarkdown } from './style.ts';
import type { Board, Item, ItemPatch, Point } from './types.ts';

const META = 'board.json';
export const OVERVIEW = 'overview.jpg';
export const COLUMN_WIDTH = 360;
const GAP = 40;
const CAPTION = 44;
const COLUMNS = 5;

export const pad = (id: number): string => String(id).padStart(3, '0');

export const slugify = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 48)
    .replace(/^-+|-+$/g, '') || 'item';

/** Turns user input into a safe folder name, or null if nothing usable is left. */
export const cleanBoardName = (input: string): string | null => {
  const name = input
    .replace(/[/\\:\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .trim()
    .slice(0, 80)
    .trim();
  return name || null;
};

export const parseUrl = (text: string): string | null => {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^(www\.)[^/]+\.[a-z]{2,}/i.test(trimmed)
      ? `https://${trimmed}`
      : null;
  if (!candidate) return null;
  try {
    return new URL(candidate).href;
  } catch {
    return null;
  }
};

/** Next free spot: the bottom of whichever column is currently shortest. */
export const placeNext = (items: Item[]): Point => {
  let best: Point = { x: 0, y: Infinity };
  for (let col = 0; col < COLUMNS; col++) {
    const x = col * (COLUMN_WIDTH + GAP);
    const y = items
      .filter((i) => i.x < x + COLUMN_WIDTH && i.x + i.w > x)
      .reduce((bottom, i) => Math.max(bottom, i.y + i.h + CAPTION + GAP), 0);
    if (y < best.y) best = { x, y };
  }
  return best;
};

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The file Claude reads first. */
export const toMarkdown = (board: Board): string => {
  const lines = [
    `# ${board.name}: design references`,
    '',
    `${board.items.length} references collected with Refboard. \`${OVERVIEW}\` shows the whole canvas; the numbers on it match the numbers below. Open the individual files for detail. Type, colours and spacing under a link were read from the live page, so prefer them over guessing from the screenshots. Notes are the collector's own words about what matters in a reference.`,
    '',
  ];
  for (const item of [...board.items].sort((a, b) => a.id - b.id)) {
    lines.push(`## ${pad(item.id)} (${item.kind}) ${oneLine(item.title)}`.trimEnd(), '');
    if (item.source) lines.push(`- Source: ${item.source}`);
    if (item.original) lines.push(`- Original: \`${item.original}\``);
    if (item.images.length === 1) lines.push(`- Image: \`${item.images[0]}\``);
    if (item.images.length > 1)
      lines.push(
        `- Page screenshots, top to bottom: ${item.images.map((f) => `\`${f}\``).join(', ')}`,
      );
    if (item.style) lines.push(...styleToMarkdown(item.style));
    if (item.status === 'failed')
      lines.push('- The page could not be captured; only the link is saved.');
    if (item.note) {
      lines.push(...(item.kind === 'note' ? [] : ['- Note:']));
      lines.push(...item.note.split('\n').map((l) => `  > ${l}`));
    }
    lines.push('');
  }
  return lines.join('\n');
};

export class Store {
  readonly root: string;

  constructor(root: string) {
    this.root = root;
    fs.mkdirSync(root, { recursive: true });
  }

  dir(name: string): string {
    if (cleanBoardName(name) !== name) throw new Error(`Invalid board name: ${name}`);
    return path.join(this.root, name);
  }

  /** Resolves a file inside a board, refusing anything that escapes the folder. */
  file(name: string, file: string): string {
    const dir = this.dir(name);
    const full = path.resolve(dir, file);
    if (!full.startsWith(dir + path.sep)) throw new Error('Path is outside the board');
    return full;
  }

  exists(name: string): boolean {
    return cleanBoardName(name) === name && fs.existsSync(path.join(this.root, name, META));
  }

  /** Most recently changed first. */
  list(): string[] {
    return fs
      .readdirSync(this.root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && this.exists(e.name))
      .map((e) => ({
        name: e.name,
        time: fs.statSync(path.join(this.root, e.name, META)).mtimeMs,
      }))
      .sort((a, b) => b.time - a.time)
      .map((e) => e.name);
  }

  /** Creates the board, or returns the existing one of that name untouched. */
  create(input: string): string {
    const name = cleanBoardName(input);
    if (!name) throw new Error('Board name is empty');
    // macOS filenames ignore case, so "Acme" and "acme" are the same folder.
    const existing = this.list().find((b) => b.toLowerCase() === name.toLowerCase());
    if (existing) return existing;
    fs.mkdirSync(this.dir(name), { recursive: true });
    this.save({ name, nextId: 1, items: [] });
    return name;
  }

  load(name: string): Board {
    const raw = JSON.parse(fs.readFileSync(this.file(name, META), 'utf8')) as Board;
    // The folder name wins, so renaming a board in Finder just works.
    return { ...raw, name };
  }

  save(board: Board): void {
    const target = this.file(board.name, META);
    // Write then rename, so a crash can never leave a half-written board.
    fs.writeFileSync(`${target}.tmp`, JSON.stringify(board, null, 2));
    fs.renameSync(`${target}.tmp`, target);
    fs.writeFileSync(this.file(board.name, 'BOARD.md'), toMarkdown(board));
  }

  /** Reserves a number up front, so parallel captures never share a filename. */
  reserveId(name: string): number {
    const board = this.load(name);
    const id = board.nextId;
    this.save({ ...board, nextId: id + 1 });
    return id;
  }

  add(
    name: string,
    item: Pick<Item, 'id' | 'kind' | 'title'> & Partial<Item>,
    ratio = 0.75,
    at?: Point,
  ): Item {
    const board = this.load(name);
    const w = item.w ?? COLUMN_WIDTH;
    const h = item.h ?? Math.round(w * ratio);
    const spot = at ?? placeNext(board.items);
    const z = board.items.reduce((max, i) => Math.max(max, i.z), 0) + 1;
    const full: Item = {
      images: [],
      addedAt: new Date().toISOString(),
      ...item,
      ...spot,
      w,
      h,
      z,
    };
    this.save({ ...board, items: [...board.items, full] });
    return full;
  }

  /** Items deleted in the meantime are skipped silently. */
  patch(name: string, patches: (Pick<Item, 'id'> & Partial<Item>)[] | ItemPatch[]): void {
    const board = this.load(name);
    const byId = new Map(patches.map((p) => [p.id, p]));
    this.save({ ...board, items: board.items.map((i) => ({ ...i, ...byId.get(i.id) })) });
  }

  /** Drops the items and returns the absolute paths of the files they owned. */
  remove(name: string, ids: number[]): string[] {
    const board = this.load(name);
    const gone = board.items.filter((i) => ids.includes(i.id));
    this.save({ ...board, items: board.items.filter((i) => !ids.includes(i.id)) });
    return gone
      .flatMap((i) => [...i.images, ...(i.original ? [i.original] : [])])
      .map((f) => this.file(name, f))
      .filter((f) => fs.existsSync(f));
  }

  /** Puts removed items back in their place. */
  restore(name: string, items: Item[]): void {
    const board = this.load(name);
    const all = [...board.items, ...items].sort((a, b) => a.id - b.id);
    this.save({ ...board, items: all });
  }

  tidy(name: string): void {
    const board = this.load(name);
    const placed: Item[] = [];
    for (const item of [...board.items].sort((a, b) => a.id - b.id)) {
      const h = Math.round((item.h / item.w) * COLUMN_WIDTH);
      placed.push({ ...item, ...placeNext(placed), w: COLUMN_WIDTH, h });
    }
    this.save({ ...board, items: placed });
  }
}
