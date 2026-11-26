/** Late IPC replies must not repopulate a switched or released native session. */
export function createNativeCaseScope(currentKey: () => string) {
  let generation = 0;
  return {
    invalidate() {
      generation++;
    },
    capture() {
      const ticket = generation;
      const key = currentKey();
      return () => ticket === generation && key === currentKey();
    },
  };
}
