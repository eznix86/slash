import { lstatSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Change } from "~/undo/changes.ts";
import { blobOf, readState } from "~/undo/file-state.ts";

export type Doubt = "besideRun" | "cutOff" | "mayBeOlder" | "onlyCopy" | "editedBetween";

export type Strangers = { paths: string[]; blobs: string[]; inodes: number[] };

type Span = [start: number, end: number];

export type Watched = { began: number; spans: Span[]; strangers: Strangers; isUnsure?: boolean };

const EMPTY_BLOB = blobOf(new Uint8Array());

const LONGEST_TICK_MS = 50;

export type Edge = "start" | "end";

function written(clock: string) {
  writeFileSync(clock, ".");
  return statSync(clock).ctimeMs;
}

export function stamp(store: string, edge: Edge) {
  const clock = join(store, "clock");
  const before = written(clock);
  const deadline = performance.now() + LONGEST_TICK_MS;
  let after = written(clock);
  while (after === before && performance.now() < deadline) after = written(clock);
  return edge === "start" ? after : before;
}

export const watchedFrom = (began: number): Watched => ({
  began,
  spans: [],
  strangers: { paths: [], blobs: [], inodes: [] },
});

const isWithin = (spans: Span[], ctime: number) => spans.some(([start, end]) => ctime >= start && ctime <= end);

function parentChangedAt(folder: string, path: string): number {
  const parent = dirname(path);
  const stats = lstatSync(join(folder, parent), { throwIfNoEntry: false });
  return stats?.isDirectory() || parent === "." ? (stats?.ctimeMs ?? 0) : parentChangedAt(folder, parent);
}

export function noteStrangers({ spans, strangers }: Watched, folder: string, paths: Iterable<string>) {
  for (const path of paths) {
    const full = join(folder, path);
    const stats = lstatSync(full, { throwIfNoEntry: false });
    if (stats?.isDirectory() || isWithin(spans, stats?.ctimeMs ?? parentChangedAt(folder, path))) continue;
    strangers.paths.push(path);
    if (!stats) continue;
    strangers.inodes.push(stats.ino);
    const { state } = readState(full);
    if ("blob" in state && state.blob !== EMPTY_BLOB) strangers.blobs.push(state.blob);
  }
  strangers.paths = [...new Set(strangers.paths)];
}

const INODE_RANGE = 2 ** 32;

type Judged = { folder: string; change: Change; inodeAtStart: number | undefined };

export function doubtOf({ began, spans, strangers, isUnsure }: Watched, judged: Judged): Doubt | undefined {
  const { folder, change, inodeAtStart } = judged;
  const { path, before, after } = change;
  if (isUnsure || strangers.paths.includes(path)) return "besideRun";
  if (after.kind === "absent") return isWithin(spans, parentChangedAt(folder, path)) ? undefined : "besideRun";
  const stats = lstatSync(join(folder, path), { throwIfNoEntry: false });
  if (!stats || strangers.inodes.includes(stats.ino) || strangers.blobs.includes(after.blob)) return "besideRun";
  const isOlder = stats.birthtimeMs <= 0 || stats.birthtimeMs < began;
  const isAnother = inodeAtStart !== undefined && stats.ino % INODE_RANGE !== inodeAtStart;
  if (isOlder && (before.kind === "absent" || isAnother)) return "mayBeOlder";
  return isWithin(spans, stats.ctimeMs) ? undefined : "besideRun";
}
