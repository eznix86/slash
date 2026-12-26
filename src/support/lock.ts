import { constants, Database } from "bun:sqlite";
import { existsSync, rmSync } from "node:fs";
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
    let lock: Lock | undefined;
    try {
      lock = tryLockWithoutJournal(path);
    } catch (error) {
      if (attempt < MOST_ATTEMPTS && UNLINKED_WHILE_OPEN.some((code) => hasCode(error, code))) continue;
      throw error;
    }
    if (!lock) return undefined;
    if (lock.isAtItsPath()) {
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

export async function waitForLockRemovedOnRelease(path: string): Promise<Disposable> {
  for (;;) {
    const lock = tryLockRemovedOnRelease(path);
    if (lock) return lock;
    await Bun.sleep(20);
  }
}

type Lock = Disposable & { isAtItsPath: () => boolean };

function tryHold(path: string, take: (database: Database) => void): Lock | undefined {
  const database = new Database(path);
  try {
    take(database);
  } catch (error) {
    database.close();
    if (hasCode(error, "SQLITE_BUSY")) return undefined;
    throw error;
  }
  return {
    isAtItsPath() {
      const hasMoved = new Int32Array(2);
      const failure = database.fileControl(constants.SQLITE_FCNTL_HAS_MOVED, hasMoved);
      return failure === 0 && hasMoved[0] === 0;
    },
    [Symbol.dispose]() {
      database.run("ROLLBACK");
      database.close();
    },
  };
}
