import type { Clock } from "~/support/clock.ts";

export function manualClock() {
  let ahead = 0;
  const alarms = new Set<{ due: number; ring: () => void }>();
  const listeners = new Set<() => void>();
  const now = () => Date.now() + ahead;

  return {
    now,
    zone: () => undefined,
    after(milliseconds: number, ring: () => void) {
      const alarm = { due: now() + milliseconds, ring };
      alarms.add(alarm);
      for (const listener of listeners) listener();
      listeners.clear();
      return { [Symbol.dispose]: () => void alarms.delete(alarm) };
    },
    alarmCount: () => alarms.size,
    async alarmSet() {
      while (alarms.size === 0) await new Promise<void>((resolve) => listeners.add(resolve));
      return Math.min(...[...alarms].map((alarm) => alarm.due)) - now();
    },
    pass(milliseconds: number) {
      ahead += milliseconds;
      for (const alarm of alarms) {
        if (alarm.due > now()) continue;
        alarms.delete(alarm);
        alarm.ring();
      }
    },
  } satisfies Clock & Record<string, unknown>;
}
