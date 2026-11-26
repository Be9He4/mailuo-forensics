export type SplitDirection = 'horizontal' | 'vertical';
type Bounds = { initialSize: number; minSize: number; maxSize: number };

export const narrowPaneQuery = '(max-width: 1050px)';
export const compactSearchQuery = '(max-width: 1100px)';

export function clampSplitSize(size: number, { minSize, maxSize }: Bounds) {
  return Math.min(maxSize, Math.max(minSize, size));
}

export function splitSizeForKey(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey'>,
  size: number,
  options: Bounds & { direction: SplitDirection; secondSide: boolean },
): number | undefined {
  if (event.key === 'Home') return clampSplitSize(options.initialSize, options);
  const [back, forward] =
    options.direction === 'horizontal' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
  if (event.key !== back && event.key !== forward) return;
  const delta = (event.shiftKey ? 40 : 10) * (event.key === back ? -1 : 1);
  return clampSplitSize(size + (options.secondSide ? -delta : delta), options);
}

export function readSplitSize(storage: Pick<Storage, 'getItem'>, key: string, bounds: Bounds) {
  const raw = key ? storage.getItem(key) : null;
  const size = Number(raw);
  return raw !== null && Number.isFinite(size) && size >= bounds.minSize && size <= bounds.maxSize
    ? size
    : clampSplitSize(bounds.initialSize, bounds);
}

export function saveSplitSize(storage: Pick<Storage, 'setItem'>, key: string, size: number) {
  if (key) storage.setItem(key, String(Math.round(size)));
}

export function splitPresentation(collapsed: boolean, narrow: boolean, drawerOpen: boolean) {
  return {
    showHandle: !collapsed && !narrow,
    showFixed: !collapsed && (!narrow || drawerOpen),
  };
}
