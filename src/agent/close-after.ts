import type { Clock } from "~/support/clock.ts";
import { messageOf } from "~/support/message-of.ts";

export const CLOSE_WAIT_MS = 5000;

export async function closeAfter(
  error: unknown,
  close: () => PromiseLike<unknown>,
  { clock, warn }: { clock: Clock; warn: (message: string) => void },
) {
  using _limit = clock.after(CLOSE_WAIT_MS, () => warn(`${messageOf(error)} (still closing the session)`));
  await Promise.try(close).catch(() => {});
}
