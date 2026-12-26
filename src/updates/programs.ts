import { existsSync, statSync } from "node:fs";
import { copyFile, link, mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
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
  await link(path, temporary).catch(() => copyFile(path, temporary));
  await rename(temporary, kept);
  await rm(temporary, { force: true });
  await dropOlderThanKept(directory, version);
}

async function dropOlderThanKept(directory: string, justKept: string) {
  const others = (await readdir(keptIn(directory))).filter((name) => isVersion(name) && name !== justKept);
  for (const version of newestFirst(others).slice(KEPT - 1)) {
    await rm(join(keptIn(directory), version), { recursive: true, force: true });
  }
}
