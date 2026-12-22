import type { PageStyle, TextStyle } from './types.ts';

/** Runs inside the captured page. Must stay self-contained: it is sent over as source text. */
export const readStyle = (): PageStyle => {
  const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const cache = new Map<string, string | null>();
  // Painting a pixel resolves every notation (oklch, lab, color-mix) to plain hex.
  const hex = (color: string): string | null => {
    const known = cache.get(color);
    if (known !== undefined || !pen) return known ?? null;
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = '#000';
    pen.fillStyle = color;
    pen.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 0] = pen.getImageData(0, 0, 1, 1).data;
    const value =
      a < 230 ? null : `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
    cache.set(color, value);
    return value;
  };

  type Tally = Map<string, number>;
  const count = (tally: Tally, key: string | null, weight: number): void => {
    if (key) tally.set(key, (tally.get(key) ?? 0) + weight);
  };
  const top = (tally: Tally, n: number): string[] =>
    [...tally]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([key]) => key);

  const roles = new Map<string, Tally>();
  const backgrounds: Tally = new Map();
  const texts: Tally = new Map();
  const buttons: Tally = new Map();
  const radii: Tally = new Map();
  const gaps: Tally = new Map();

  const root = [document.body, document.documentElement].map((el) =>
    hex(getComputedStyle(el).backgroundColor),
  );
  count(backgrounds, root[0] ?? root[1] ?? '#ffffff', innerWidth * innerHeight);

  for (const el of [...document.querySelectorAll('body *')].slice(0, 5000)) {
    const box = el.getBoundingClientRect();
    const css = getComputedStyle(el);
    if (box.width < 2 || box.height < 2 || css.visibility === 'hidden') continue;
    const area = Math.min(box.width, innerWidth) * box.height;
    const isButton = el.matches('button, [role="button"], a[class*="button" i], a[class*="btn" i]');
    const fill = hex(css.backgroundColor);
    count(backgrounds, fill, area);
    if (isButton && fill) count(buttons, `${fill} with ${hex(css.color) ?? 'unknown'} text`, 1);
    if (parseFloat(css.borderTopLeftRadius) > 0 && (fill || el.matches('img, video, button')))
      count(
        radii,
        parseFloat(css.borderTopLeftRadius) >= 999 ? 'pill' : css.borderTopLeftRadius,
        1,
      );
    for (const gap of [css.rowGap, css.columnGap, css.paddingTop, css.paddingLeft])
      if (parseFloat(gap) >= 4 && gap.endsWith('px'))
        count(gaps, `${Math.round(parseFloat(gap))}px`, 1);

    const text = [...el.childNodes]
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent?.trim() ?? '')
      .join('');
    if (!text) continue;
    count(texts, hex(css.color), text.length);
    const heading = el.closest('h1, h2, h3')?.tagName.toLowerCase();
    const role =
      heading ??
      (el.closest('button, [role="button"]') || isButton
        ? 'button'
        : el.closest('nav')
          ? 'nav'
          : 'body');
    const family = css.fontFamily.split(',')[0]?.replace(/["']/g, '').trim() ?? '';
    const tally = roles.get(role) ?? new Map<string, number>();
    roles.set(role, tally);
    const style: Omit<TextStyle, 'role'> = {
      font: family,
      size: css.fontSize,
      weight: css.fontWeight,
      lineHeight: css.lineHeight,
      letterSpacing: css.letterSpacing,
    };
    count(tally, JSON.stringify(style), text.length);
  }

  return {
    text: ['h1', 'h2', 'h3', 'body', 'nav', 'button'].flatMap((role) => {
      const [best] = top(roles.get(role) ?? new Map(), 1);
      return best ? [{ role, ...(JSON.parse(best) as Omit<TextStyle, 'role'>) }] : [];
    }),
    backgrounds: top(backgrounds, 6),
    textColors: top(texts, 5),
    buttons: top(buttons, 3),
    radii: top(radii, 4),
    spacing: top(gaps, 6).sort((a, b) => parseFloat(a) - parseFloat(b)),
  };
};

const clean = (value: unknown): string =>
  String(value ?? '')
    .replace(/[^\p{L}\p{N}#%.,()_ -]/gu, '')
    .slice(0, 80);
const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.slice(0, 8).map(clean).filter(Boolean) : [];

/** The page could have tampered with the result, so only plain, short values are kept. */
export const checkStyle = (raw: unknown): PageStyle | undefined => {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const text = (Array.isArray(r['text']) ? r['text'] : []).slice(0, 6).map((t) => {
    const s = (t ?? {}) as Record<string, unknown>;
    return {
      role: clean(s['role']),
      font: clean(s['font']),
      size: clean(s['size']),
      weight: clean(s['weight']),
      lineHeight: clean(s['lineHeight']),
      letterSpacing: clean(s['letterSpacing']),
    };
  });
  return {
    text,
    backgrounds: list(r['backgrounds']),
    textColors: list(r['textColors']),
    buttons: list(r['buttons']),
    radii: list(r['radii']),
    spacing: list(r['spacing']),
  };
};

export const styleToMarkdown = (style: PageStyle): string[] => {
  const line = (label: string, values: string[]): string[] =>
    values.length ? [`- ${label}: ${values.join(', ')}`] : [];
  return [
    ...(style.text.length
      ? [
          '- Type:',
          ...style.text.map(
            (t) =>
              `  - ${t.role}: ${t.font}, ${t.size}, weight ${t.weight}, line height ${t.lineHeight}, letter spacing ${t.letterSpacing}`,
          ),
        ]
      : []),
    ...line('Background colours, most used first', style.backgrounds),
    ...line('Text colours, most used first', style.textColors),
    ...line('Buttons', style.buttons),
    ...line('Corner radii', style.radii),
    ...line('Common spacing', style.spacing),
  ];
};
