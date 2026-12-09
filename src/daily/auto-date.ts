/** Calendar rollover only: manually opening a historical date does not trigger a switch. */
export function createAutoDateRollover(dependencies: {
  today: () => string;
  currentDate: () => string;
  blocked: () => boolean;
  setPending: (pending: boolean) => void;
  switchDate: (date: string) => Promise<void>;
}) {
  let observedDay = dependencies.today();
  let pendingDay: string | undefined;
  let running = false;
  async function resume(): Promise<void> {
    if (!pendingDay || running) return;
    if (dependencies.currentDate() === pendingDay) { pendingDay = undefined; dependencies.setPending(false); return; }
    if (dependencies.blocked()) { dependencies.setPending(true); return; }
    running = true;
    try {
      await dependencies.switchDate(pendingDay);
      if (dependencies.currentDate() === pendingDay) { pendingDay = undefined; dependencies.setPending(false); }
    } finally { running = false; }
  }
  return {
    async check(coldStart = false): Promise<void> {
      const today = dependencies.today();
      if (coldStart || today !== observedDay) { observedDay = today; pendingDay = today; }
      await resume();
    },
    resume,
  };
}
