// Coalesce invalidations, including one trailing read if state changes mid-request.
export function activityRefresh(read: () => Promise<void>, active: () => boolean, interval = 900) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false,
    reading = false,
    stopped = false;
  function schedule(delay: number) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void run();
    }, delay);
  }
  async function run() {
    if (stopped) return;
    reading = true;
    pending = false;
    try {
      await read();
    } finally {
      reading = false;
      if (!stopped && (pending || active())) schedule(pending ? 30 : interval);
    }
  }
  return {
    invalidate() {
      if (stopped || pending) return;
      pending = true;
      if (!reading) schedule(30);
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
