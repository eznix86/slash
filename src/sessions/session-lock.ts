import { join } from "node:path";
import { isHeld, tryLockRemovedOnRelease } from "~/support/lock.ts";

export function tryLockSession(directory: string, id: string) {
  return tryLockRemovedOnRelease(join(directory, `${id}.lock`));
}

export const isSessionRunning = (path: string) => isHeld(`${path}.lock`);
