import assert from 'node:assert/strict';
import { test } from 'node:test';
import { besideWidget, defaultSpot, snapToEdge, WIDGET } from '../src/geometry.ts';

// A second screen to the left of the main one, so coordinates are negative.
const areas = [
  { x: 0, y: 34, width: 1512, height: 870 },
  { x: -1920, y: 25, width: 1920, height: 1055 },
  { x: 0, y: 25, width: 900, height: 500 },
];

test('the canvas stays on screen and never covers the icon', () => {
  for (const area of areas)
    for (const fx of [0, 1])
      for (const fy of [0, 0.5, 1]) {
        const spot = snapToEdge(
          { x: area.x + fx * area.width, y: area.y + fy * area.height },
          area,
        );
        for (const size of [
          { width: 760, height: 520 },
          { width: 4000, height: 3000 },
        ]) {
          const r = besideWidget(spot, size, area);
          assert.ok(r.x >= area.x && r.x + r.width <= area.x + area.width);
          assert.ok(r.y >= area.y && r.y + r.height <= area.y + area.height);
          assert.ok(r.x + r.width <= spot.x || r.x >= spot.x + WIDGET);
        }
      }
});

test('the icon rests on the nearer edge', () => {
  const [area] = areas;
  assert.ok(area);
  assert.equal(snapToEdge({ x: 300, y: 400 }, area).x, 4);
  assert.equal(snapToEdge({ x: 1100, y: 400 }, area).x, 1512 - WIDGET - 4);
  assert.deepEqual(snapToEdge(defaultSpot(area), area), defaultSpot(area));
});
