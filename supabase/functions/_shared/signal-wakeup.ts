/** A wake-up only asks the existing worker to claim committed work. Never
 * pass a signal, trade or message from the scanner as dispatch authority.
 * Coalesce overlapping notifications into one follow-up pass, so that a
 * commit made after an earlier claim isn't stranded until the next cron.
 * The caller joins the worker before returning from the Edge invocation. */
export function signalWakeup(run: (() => Promise<unknown>) | undefined, failed: () => void) {
  let pending = false;
  let running: Promise<void> | undefined;
  return {
    wake() {
      if (!run) return;
      pending = true;
      if (running) return;
      running = Promise.resolve().then(async () => {
        try {
          while (pending) {
            pending = false;
            try { await run(); }
            catch { failed(); } // Existing leased queues handle recovery.
          }
        } finally { running = undefined; }
      });
    },
    async join() { await running; },
  };
}
