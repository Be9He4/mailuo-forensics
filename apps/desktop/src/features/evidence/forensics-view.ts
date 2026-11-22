/** A response belongs only to the latest request in the mounted view. */
export function forensicsView() {
  let epoch = 0;
  let active = true;
  return {
    begin() {
      const issued = ++epoch;
      return () => active && issued === epoch;
    },
    close() {
      active = false;
    },
  };
}
