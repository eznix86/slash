import { join } from "node:path";
import { tryLockRemovedOnRelease } from "~/support/lock.ts";

export function tryLockSession(directory: string, id: string) {
  return tryLockRemovedOnRelease(join(directory, `${id}.lock`));
}
