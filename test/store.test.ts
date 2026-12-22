import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cleanBoardName, parseUrl, slugify, Store } from '../src/store.ts';

const fresh = (): Store => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'refboard-test-')));

test('board names cannot escape the root folder', () => {
  assert.equal(cleanBoardName('../../etc'), 'etc');
  assert.equal(cleanBoardName('  Acme / Web: 2027 '), 'Acme Web 2027');
  assert.equal(cleanBoardName(' .. '), null);
  const store = fresh();
  store.create('A');
  assert.throws(() => store.dir('../A'));
  assert.throws(() => store.file('A', '../../secret'));
});

test('urls are told apart from plain text', () => {
  assert.equal(parseUrl(' https://stripe.com '), 'https://stripe.com/');
  assert.equal(parseUrl('www.linear.app/x'), 'https://www.linear.app/x');
  for (const text of ['see https://a.com', 'hello', 'file:///etc/passwd', 'javascript:alert(1)'])
    assert.equal(parseUrl(text), null);
});

test('slugs are safe filenames', () => {
  assert.equal(slugify('Über Größe & Co.'), 'uber-gro-e-co');
  assert.equal(slugify('///'), 'item');
});

test('creating an existing board keeps its content', () => {
  const store = fresh();
  store.create('Acme');
  store.add('Acme', { id: store.reserveId('Acme'), kind: 'note', title: '', note: 'keep' });
  assert.equal(store.create('acme'), 'Acme');
  assert.equal(store.load('Acme').items.length, 1);
});

test('ids stay unique after deletion and items do not overlap', () => {
  const store = fresh();
  store.create('A');
  for (let i = 0; i < 12; i++)
    store.add('A', { id: store.reserveId('A'), kind: 'image', title: 't' }, 0.4 + (i % 4) / 2);
  store.remove('A', [12]);
  assert.equal(store.reserveId('A'), 13);
  store.tidy('A');
  const { items } = store.load('A');
  for (const a of items)
    for (const b of items)
      if (a.id < b.id)
        assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
});

test('BOARD.md lists files, sources and notes', () => {
  const store = fresh();
  store.create('A');
  store.add('A', {
    id: store.reserveId('A'),
    kind: 'link',
    title: 'Two\nlines',
    source: 'https://a.com/',
    images: ['001-a-1.jpg', '001-a-2.jpg'],
    note: 'Nice nav',
  });
  const text = fs.readFileSync(store.file('A', 'BOARD.md'), 'utf8');
  for (const part of ['## 001 (link) Two lines', 'https://a.com/', '`001-a-2.jpg`', '> Nice nav'])
    assert.ok(text.includes(part), part);
});
