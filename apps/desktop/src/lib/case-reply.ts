/** Discard replies after replacement, navigation, or component teardown. */
export function caseReplies(currentCase: () => string) {
  let generation = 0;
  return {
    begin() {
      const epoch = ++generation,
        caseId = currentCase();
      return () => epoch === generation && caseId === currentCase();
    },
    invalidate() {
      generation++;
    },
  };
}
