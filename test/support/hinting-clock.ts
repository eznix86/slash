import { HINT_AFTER_MS } from "~/commands/run/stay-hint.ts";
import { type Clock, systemClock } from "~/support/clock.ts";

export const hintingAfter = (milliseconds: string | undefined): Clock | undefined =>
  milliseconds === undefined
    ? undefined
    : {
        ...systemClock,
        after: (wait, ring) => systemClock.after(wait === HINT_AFTER_MS ? Number(milliseconds) : wait, ring),
      };
