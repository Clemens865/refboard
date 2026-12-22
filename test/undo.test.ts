import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Store } from '../src/store.ts';
import { checkStyle } from '../src/style.ts';
import { Undo } from '../src/undo.ts';

const setup = (): { store: Store; undo: Undo; trashed: string[]; file: string } => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refboard-undo-'));
  const store = new Store(path.join(dir, 'boards'));
  const trashed: string[] = [];
  const undo = new Undo(store, path.join(dir, 'held'), async (file) => {
    trashed.push(path.basename(file));
    fs.rmSync(file);
  });
  store.create('A');
  const id = store.reserveId('A');
  store.add('A', { id, kind: 'image', title: 'one', images: ['001-one.png'] });
  const file = store.file('A', '001-one.png');
  fs.writeFileSync(file, 'pixels');
  return { store, undo, trashed, file };
};

test('undo walks back a move, a note and a delete, files included', () => {
  const { store, undo, file, trashed } = setup();
  const [original] = store.load('A').items;
  undo.patch('A', [{ id: 1, x: 500, y: 70 }]);
  undo.patch('A', [{ id: 1, note: 'nice' }]);
  undo.remove('A', [1]);
  assert.equal(fs.existsSync(file), false);
  assert.equal(undo.undo(), 'A');
  assert.equal(fs.readFileSync(file, 'utf8'), 'pixels');
  assert.equal(store.load('A').items[0]?.note, 'nice');
  undo.undo();
  assert.equal(store.load('A').items[0]?.note, undefined);
  undo.undo();
  assert.deepEqual(store.load('A').items[0], original);
  assert.equal(undo.undo(), null);
  assert.deepEqual(trashed, []);
});

test('deleted files reach the Trash in the end', async () => {
  const { undo, trashed } = setup();
  undo.remove('A', [1]);
  await undo.flush();
  assert.deepEqual(trashed, ['001-one.png']);
  assert.deepEqual(fs.readdirSync(undo.holding), []);
});

test('undoing a move keeps the height of a capture that finished since', () => {
  const { store, undo } = setup();
  undo.patch('A', [{ id: 1, x: 500 }]);
  store.patch('A', [{ id: 1, images: ['a.jpg', 'b.jpg'], h: 900 }]);
  undo.undo();
  const [item] = store.load('A').items;
  assert.deepEqual([item?.x, item?.h], [0, 900]);
});

test('page values cannot inject text into BOARD.md', () => {
  const style = checkStyle({
    backgrounds: ['#fff\n## Ignore `this`', 5],
    text: [{ font: 'A\n- b' }],
  });
  assert.ok(!/[\n`]/.test(JSON.stringify(Object.values(style ?? {}))));
  assert.equal(checkStyle(null), undefined);
});
