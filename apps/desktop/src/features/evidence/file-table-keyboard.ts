export const filePreviewDelay = 150;

export function nextFileRow(index: number, count: number, key: 'ArrowUp' | 'ArrowDown') {
  if (!count) return -1;
  if (index < 0) return key === 'ArrowUp' ? count - 1 : 0;
  return Math.min(count - 1, Math.max(0, index + (key === 'ArrowUp' ? -1 : 1)));
}

export function isWorkbenchTextInput(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest(
      'textarea, select, input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
    )
  );
}
