import type { Point } from './types.ts';

export interface Rect extends Point {
  width: number;
  height: number;
}

export const WIDGET = 92;
const EDGE = 4;
const GAP = 10;

const clamp = (value: number, min: number, max: number): number =>
  Math.round(Math.min(Math.max(value, min), Math.max(min, max)));

/** Right edge, a little below the middle: clear of menus, scrollbar ends and the Dock. */
export const defaultSpot = (area: Rect): Point => ({
  x: area.x + area.width - WIDGET - EDGE,
  y: Math.round(area.y + area.height * 0.62),
});

/** Rests the icon against the nearer side of the screen, fully visible. */
export const snapToEdge = (at: Point, area: Rect): Point => ({
  x:
    at.x + WIDGET / 2 < area.x + area.width / 2
      ? area.x + EDGE
      : area.x + area.width - WIDGET - EDGE,
  y: clamp(at.y, area.y + EDGE, area.y + area.height - WIDGET - EDGE),
});

/** Opens the canvas beside the icon, on whichever side has room, without covering it. */
export const besideWidget = (
  widget: Point,
  size: { width: number; height: number },
  area: Rect,
): Rect => {
  const width = Math.min(size.width, area.width - WIDGET - 2 * GAP);
  const height = Math.min(size.height, area.height - 2 * GAP);
  const onRight = widget.x + WIDGET / 2 > area.x + area.width / 2;
  const x = onRight ? widget.x - width - EDGE : widget.x + WIDGET + EDGE;
  return {
    x: clamp(x, area.x + GAP, area.x + area.width - width - GAP),
    y: clamp(widget.y + WIDGET / 2 - height / 2, area.y + GAP, area.y + area.height - height - GAP),
    width: Math.round(width),
    height: Math.round(height),
  };
};
