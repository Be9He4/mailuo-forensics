// Executed inside Chromium: measure rendered text (including disabled controls,
// placeholders and SVG node labels), not token pairs from a stylesheet.
export function renderMetrics(selector: string) {
  const root = document.querySelector<HTMLElement>(selector);
  if (!root) throw Error('Missing audit surface: ' + selector);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const pixels = new Map<string, number[]>();
  const rgba = (color: string) => {
    let v = pixels.get(color);
    if (!v) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      v = Array.from(ctx.getImageData(0, 0, 1, 1).data);
      v[3] /= 255;
      pixels.set(color, v);
    }
    return v;
  };
  const over = (a: number[], b: number[]) => {
    const alpha = a[3] + b[3] * (1 - a[3]);
    return [0, 1, 2]
      .map((i) => (alpha ? (a[i] * a[3] + b[i] * b[3] * (1 - a[3])) / alpha : 0))
      .concat(alpha);
  };
  const lum = (rgb: number[]) =>
    rgb.slice(0, 3).reduce((n, c, i) => {
      const k = c / 255;
      return (
        n + [0.2126, 0.7152, 0.0722][i] * (k <= 0.04045 ? k / 12.92 : ((k + 0.055) / 1.055) ** 2.4)
      );
    }, 0);
  const transparent = [0, 0, 0, 0];
  const issues = new Set<string>();
  let samples = 0,
    minContrast = Infinity,
    minFont = Infinity,
    overflow = 0;
  const visible = (el: Element) =>
    el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length > 0;
  const hostOverflow = (el: Element) => {
    if (!el.clientWidth || !visible(el)) return;
    const extra = el.scrollWidth - el.clientWidth;
    overflow = Math.max(overflow, extra);
    if (extra > 0) issues.add('overflow ' + extra + 'px ' + el.tagName + '.' + el.className);
  };
  for (const el of [document.documentElement, document.querySelector('main')!, root])
    hostOverflow(el);
  for (const el of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
    if (!visible(el) || el.closest('.sr-only') || el.matches('option,svg title,script,style'))
      continue;
    if (el instanceof HTMLElement && !el.matches('input,textarea,select') && !el.closest('svg'))
      hostOverflow(el);
    const direct = Array.from(el.childNodes).find(
      (n) =>
        n.nodeType === Node.TEXT_NODE &&
        n.textContent?.trim() &&
        (() => {
          const r = document.createRange();
          r.selectNode(n);
          return r.getClientRects().length > 0;
        })(),
    );
    const control =
      el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement ||
      (el instanceof HTMLInputElement && !['checkbox', 'radio', 'hidden'].includes(el.type));
    if (!direct && !control) continue;
    const s = getComputedStyle(el);
    const placeholder =
      (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) &&
      !el.value &&
      !!el.placeholder;
    const svg = el instanceof SVGTextElement ? (el as SVGTextElement) : undefined;
    const color = svg
      ? s.fill
      : placeholder
        ? getComputedStyle(el, '::placeholder').color
        : s.webkitTextFillColor;
    let fg = rgba(color),
      bg = transparent;
    if (svg) {
      const rect = svg.parentElement?.querySelector('rect');
      if (rect) bg = rgba(getComputedStyle(rect).fill);
      fg = over(fg, bg);
    }
    for (let node: Element | null = el; node; node = node.parentElement) {
      const cs = getComputedStyle(node),
        layer = rgba(cs.backgroundColor);
      fg = over(fg, layer);
      bg = over(bg, layer);
      fg[3] *= Number(cs.opacity);
      bg[3] *= Number(cs.opacity);
    }
    const white = [255, 255, 255, 1],
      a = lum(over(fg, white)),
      b = lum(over(bg, white));
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const font = parseFloat(s.fontSize) * (svg?.getScreenCTM()?.a ?? 1);
    minContrast = Math.min(minContrast, ratio);
    minFont = Math.min(minFont, font);
    samples++;
    const label = (
      direct?.textContent?.trim() ||
      el.getAttribute('aria-label') ||
      el.tagName
    ).slice(0, 30);
    if (ratio < 4.5) issues.add('contrast ' + ratio.toFixed(3) + ' ' + label);
    if (font < 12) issues.add('font ' + font.toFixed(2) + 'px ' + label);
  }
  const mainHeadings = Array.from(document.querySelectorAll('main :is(h1,h2,h3,h4,h5,h6)')).filter(
    visible,
  );
  let depth = 0;
  for (const el of mainHeadings) {
    const next = Number(el.tagName.slice(1));
    if (next > depth + 1) issues.add('heading ' + depth + '→' + next + ' ' + el.textContent);
    depth = next;
  }
  return { samples, minContrast, minFont, overflow, issues: [...issues] };
}
