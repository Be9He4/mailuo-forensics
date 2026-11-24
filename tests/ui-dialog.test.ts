import { expect, it, vi } from 'vitest';
import { dialogBackdrop } from '../apps/desktop/src/ui/dialog-backdrop';

function fixture() {
  const dialog = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 10, top: 10, right: 90, bottom: 90 }) as DOMRect,
  });
  const event = (x: number, target: EventTarget = dialog) =>
    ({ clientX: x, clientY: x, target }) as MouseEvent;
  const dismiss = vi.fn();
  return { event, dismiss, backdrop: dialogBackdrop(() => dialog, dismiss) };
}

it('dismisses only when a click starts and ends on the native backdrop', () => {
  const { event, dismiss, backdrop } = fixture();
  backdrop.pointerDown(event(30));
  backdrop.click(event(4));
  backdrop.pointerDown(event(4));
  backdrop.click(event(30));
  backdrop.pointerDown(event(4, new EventTarget()));
  backdrop.click(event(4));
  expect(dismiss).not.toHaveBeenCalled();
  backdrop.pointerDown(event(4));
  backdrop.click(event(4));
  expect(dismiss).toHaveBeenCalledOnce();
});

it('does not turn cancelled pointer gestures or keyboard clicks into backdrop dismissal', () => {
  const { event, dismiss, backdrop } = fixture();
  backdrop.pointerDown(event(4));
  backdrop.reset();
  backdrop.click(event(4));
  expect(dismiss).not.toHaveBeenCalled();
});
