/** Native dialogs retarget backdrop gestures to the dialog itself. */
export function dialogBackdrop(
  element: () => (EventTarget & Pick<HTMLDialogElement, 'getBoundingClientRect'>) | undefined,
  dismiss: () => void,
) {
  let pressedOutside = false;
  function outside(event: Pick<MouseEvent, 'target' | 'clientX' | 'clientY'>) {
    const dialog = element();
    if (!dialog || event.target !== dialog) return false;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    return (
      event.clientX < left ||
      event.clientX >= right ||
      event.clientY < top ||
      event.clientY >= bottom
    );
  }
  return {
    pointerDown(event: MouseEvent) {
      pressedOutside = outside(event);
    },
    reset() {
      pressedOutside = false;
    },
    click(event: MouseEvent) {
      const shouldDismiss = pressedOutside && outside(event);
      pressedOutside = false;
      if (shouldDismiss) dismiss();
    },
  };
}
