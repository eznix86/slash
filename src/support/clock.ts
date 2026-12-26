import { zoneAtStart, zoneOfTheMac } from "~/support/zone.ts";

export type Clock = {
  now: () => number;
  zone: () => string | undefined;
  after: (milliseconds: number, ring: () => void) => Disposable;
};

export const systemClock: Clock = {
  now: Date.now,
  zone: () => zoneOfTheMac(zoneAtStart.TZ),
  after(milliseconds, ring) {
    const timer = setTimeout(ring, milliseconds);
    return { [Symbol.dispose]: () => clearTimeout(timer) };
  },
};
