import { Database } from "bun:sqlite";
import { existsSync, rmSync, statSync } from "node:fs";
import { hasCode } from "~/support/files.ts";

const UNLINKED_WHILE_OPEN = ["SQLITE_IOERR_VNODE", "SQLITE_IOERR_FSTAT"];
const MOST_ATTEMPTS = 100;

export function tryLock(path: string) {
  return tryHold(path, (database) => database.run("BEGIN EXCLUSIVE"));
}

export function tryShare(path: string) {
  return tryHold(path, (database) => {
    database.run("BEGIN");
    database.query("SELECT 1 FROM sqlite_master").all();
  });
}

export function isHeld(path: string) {
  if (!existsSync(path)) return false;
  try {
    using share = tryShare(path);
    return !share;
  } catch (error) {
    if (UNLINKED_WHILE_OPEN.some((code) => hasCode(error, code))) return false;
    throw error;
  }
}

export function tryLockRemovedOnRelease(path: string): Disposable | undefined {
  for (let attempt = 1; ; attempt++) {
    const before = inodeOf(path);
    let lock: Disposable | undefined;
    try {
      lock = tryLockWithoutJournal(path);
    } catch (error) {
      if (attempt < MOST_ATTEMPTS && UNLINKED_WHILE_OPEN.some((code) => hasCode(error, code))) continue;
      throw error;
    }
    if (!lock) return undefined;
    if (before !== undefined && inodeOf(path) === before) {
      return {
        [Symbol.dispose]() {
          using _lock = lock;
          rmSync(path, { force: true });
        },
      };
    }
    lock[Symbol.dispose]();
  }
}

function tryLockWithoutJournal(path: string) {
  return tryHold(path, (database) => {
    database.run("PRAGMA journal_mode = MEMORY");
    database.run("BEGIN EXCLUSIVE");
  });
}

export async function waitForLock(path: string): Promise<Disposable> {
  for (;;) {
    const lock = tryLock(path);
    if (lock) return lock;
    await Bun.sleep(20);
  }
}

function tryHold(path: string, take: (database: Database) => void): Disposable | undefined {
  const database = new Database(path);
  try {
    take(database);
  } catch (error) {
    database.close();
    if (hasCode(error, "SQLITE_BUSY")) return undefined;
    throw error;
  }
  return {
    [Symbol.dispose]() {
      database.run("ROLLBACK");
      database.close();
    },
  };
}

function inodeOf(path: string) {
  return statSync(path, { bigint: true, throwIfNoEntry: false })?.ino;
}
