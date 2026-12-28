import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LOCK_NAMES, lockEntries, type LockName } from "~/inspect/lock-files.ts";

function entriesIn(folder: string, name: LockName) {
  const path = join(folder, name);
  if (!existsSync(path)) return [];
  try {
    return lockEntries(name, readFileSync(path, "utf8"));
  } catch {
    return [];
  }
}

export const lockedKeys = (folder: string) =>
  LOCK_NAMES.flatMap((name) => entriesIn(folder, name)).map(({ name, version }) => `npm:${name}:${version}`);
