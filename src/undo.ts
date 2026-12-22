import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Store } from './store.ts';
import type { Item, ItemPatch } from './types.ts';

const LIMIT = 50;

interface Step {
  board: string;
  before: Item[];
  removed: boolean;
  files: { from: string; to: string }[];
}

/**
 * Remembers moves, notes and deletions. Deleted files wait in a holding folder and only go
 * to the Trash once they can no longer be brought back.
 */
export class Undo {
  readonly store: Store;
  readonly holding: string;
  readonly trash: (file: string) => Promise<void>;
  private steps: Step[] = [];

  constructor(store: Store, holding: string, trash: (file: string) => Promise<void>) {
    this.store = store;
    this.holding = holding;
    this.trash = trash;
    fs.mkdirSync(holding, { recursive: true });
  }

  private push(step: Step): void {
    this.steps.push(step);
    if (this.steps.length > LIMIT) {
      const old = this.steps.shift();
      for (const { to } of old?.files ?? []) void this.trash(to).catch(console.error);
    }
  }

  private items(board: string, ids: number[]): Item[] {
    return this.store.load(board).items.filter((i) => ids.includes(i.id));
  }

  patch(board: string, patches: ItemPatch[]): void {
    const before = this.items(
      board,
      patches.map((p) => p.id),
    );
    this.store.patch(board, patches);
    this.push({ board, before, removed: false, files: [] });
  }

  tidy(board: string): void {
    const before = this.store.load(board).items;
    this.store.tidy(board);
    this.push({ board, before, removed: false, files: [] });
  }

  remove(board: string, ids: number[]): void {
    const before = this.items(board, ids);
    const files = this.store.remove(board, ids).map((from) => {
      const dir = path.join(this.holding, randomUUID());
      const to = path.join(dir, path.basename(from));
      fs.mkdirSync(dir);
      fs.renameSync(from, to);
      return { from, to };
    });
    this.push({ board, before, removed: true, files });
  }

  /** Returns the board that changed, or null if there was nothing to undo. */
  undo(): string | null {
    const step = this.steps.pop();
    if (!step) return null;
    const { board, before, removed, files } = step;
    if (!this.store.exists(board)) {
      for (const { to } of files) void this.trash(to).catch(console.error);
      return null;
    }
    if (removed) {
      for (const { from, to } of files) fs.renameSync(to, from);
      this.store.restore(
        board,
        // Its capture finished without it, so offer "Try again" instead of loading forever.
        before.map((i) => (i.status === 'capturing' ? { ...i, status: 'failed' as const } : i)),
      );
    } else {
      const now = new Map(this.store.load(board).items.map((i) => [i.id, i]));
      this.store.patch(
        board,
        before.map(({ id, x, y, w, h, z, note, images }) => {
          // A capture that finished since then has given the item its real height.
          const same = now.get(id)?.images.length === images.length;
          return { id, x, y, z, note, ...(same && { w, h }) } as ItemPatch;
        }),
      );
    }
    return board;
  }

  /** Sends everything held back to the Trash. Called on start and quit. */
  async flush(): Promise<void> {
    this.steps = [];
    for (const dir of fs.readdirSync(this.holding)) {
      const full = path.join(this.holding, dir);
      for (const file of fs.readdirSync(full)) await this.trash(path.join(full, file));
      fs.rmdirSync(full);
    }
  }
}
