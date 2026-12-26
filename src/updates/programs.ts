import { existsSync, linkSync, mkdirSync, rmSync, statSync } from "node:fs";
import { copyFile, link, mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { tryLock, tryShare } from "~/support/lock.ts";
import { isVersion, newestFirst } from "~/updates/version.ts";

const KEPT = 2;

export type RunningProgram = { path: string; isReplaced: () => boolean };

export function identifyProgram(execPath: string): RunningProgram {
  const path = execPath.replace(/ \(deleted\)$/, "");
  const fileAt = () => {
    const found = statSync(path, { throwIfNoEntry: false });
    return found && `${found.dev}:${found.ino}`;
  };
  const atStart = fileAt();
  return { path, isReplaced: () => fileAt() !== atStart };
}

export const runningProgram = identifyProgram(process.execPath);

const keptIn = (directory: string) => join(directory, "programs");

const keptPath = (directory: string, version: string) => join(keptIn(directory), version, "slash");

const holdPath = (directory: string, version: string) => join(keptIn(directory), "locks", version);

const held: Disposable[] = [];

export function keepRunningProgram(running: RunningProgram, directory: string, version: string): Disposable {
  const holds = new DisposableStack();
  held.push(holds);
  try {
    mkdirSync(join(keptIn(directory), "locks"), { recursive: true, mode: 0o700 });
    const hold = tryShare(holdPath(directory, version));
    if (hold) holds.use(hold);
    mkdirSync(join(keptIn(directory), version), { recursive: true, mode: 0o700 });
    const kept = keptPath(directory, version);
    if (!existsSync(kept) && !running.isReplaced()) {
      linkSync(running.path, kept);
      if (running.isReplaced()) rmSync(kept);
    }
  } catch {
    return holds;
  }
  return holds;
}

export function programForHosts(running: RunningProgram, directory: string, version: string) {
  if (!running.isReplaced()) return running.path;
  const kept = keptPath(directory, version);
  return existsSync(kept) ? kept : running.path;
}

export async function keepProgram(directory: string, path: string, version: string) {
  const kept = keptPath(directory, version);
  await mkdir(join(keptIn(directory), version), { recursive: true, mode: 0o700 });
  const temporary = `${kept}.${process.pid}.tmp`;
  await rm(temporary, { force: true });
  try {
    await link(path, temporary).catch(() => copyFile(path, temporary));
    await rename(temporary, kept);
  } finally {
    await rm(temporary, { force: true });
  }
  await dropUnused(directory);
}

async function dropUnused(directory: string) {
  await mkdir(join(keptIn(directory), "locks"), { recursive: true, mode: 0o700 });
  const versions = (await readdir(keptIn(directory))).filter(isVersion);
  for (const version of newestFirst(versions).slice(KEPT)) {
    using unused = tryLock(holdPath(directory, version));
    if (unused) await rm(join(keptIn(directory), version), { recursive: true, force: true });
  }
}
