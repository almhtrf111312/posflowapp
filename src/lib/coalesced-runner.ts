/**
 * Runs an async job after a quiet period, merging close triggers into one run, and never overlapping two runs:
 * a trigger during a run schedules exactly one more run after it. Used to reload server data on bursts of app events.
 */
export function createCoalescedRunner(job: () => Promise<unknown>, delayMs: number) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let again = false;
  let stopped = false;
  const run = async (): Promise<void> => {
    if (stopped) return;
    if (running) { again = true; return; }
    running = true;
    try { await job(); } catch (e) { console.warn('[coalesced-runner] job failed:', e); } finally {
      running = false;
      if (again && !stopped) { again = false; void run(); }
    }
  };
  return {
    trigger() {
      if (stopped) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; void run(); }, delayMs);
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
