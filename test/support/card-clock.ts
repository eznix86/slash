import { CARD_WAIT_MS } from "~/agent/undo-keeping.ts";
import { type Clock, systemClock } from "~/support/clock.ts";

const never: Disposable = { [Symbol.dispose]() {} };

export const patientForCard = (clock: Clock = systemClock): Clock => ({
  ...clock,
  after: (wait, ring) => (wait === CARD_WAIT_MS ? never : clock.after(wait, ring)),
});

export const lateForCard: Clock = {
  ...systemClock,
  after: (wait, ring) => systemClock.after(wait === CARD_WAIT_MS ? 0 : wait, ring),
};
