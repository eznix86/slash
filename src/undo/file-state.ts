import { constants, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { chmod, copyFile, mkdir, rm, rmdir, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { hasCode } from "~/support/files.ts";
import { type Aside, noteSwap, place, takeAside, TEMPORARY_PREFIX } from "~/undo/aside.ts";

export const MOST_BYTES = 5 * 1024 * 1024;

export type Present = { kind: "file" | "executable" | "symlink"; blob: string; mode?: number };

export type FileState = { kind: "absent" } | Present;

export type Current = FileState | { kind: "large"; signature: string };

export type Found = { state: FileState; content?: Uint8Array } | { state: Current | { kind: "unkept" } };

export const ABSENT: FileState = { kind: "absent" };

export const isStorable = (state: Current | { kind: "unkept" }): state is FileState =>
  state.kind !== "unkept" && state.kind !== "large";

export function isSameState(one: Current, other: Current) {
  if ("blob" in one) return one.kind === other.kind && "blob" in other && one.blob === other.blob;
  if (one.kind === "large") return other.kind === "large" && one.signature === other.signature;
  return other.kind === "absent";
}

export function signatureOf(path: string) {
  const file = Bun.file(path);
  return `${file.size}:${file.lastModified}`;
}

export function blobOf(content: Uint8Array) {
  return new Bun.CryptoHasher("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
}

export function readState(path: string): Found {
  try {
    const stats = lstatSync(path);
    if (stats.isDirectory()) return { state: ABSENT };
    if (stats.isSymbolicLink()) {
      const content = readlinkSync(path, { encoding: "buffer" });
      return { state: { kind: "symlink", blob: blobOf(content) }, content };
    }
    if (!stats.isFile()) return { state: { kind: "unkept" } };
    if (stats.size > MOST_BYTES) return { state: { kind: "large", signature: signatureOf(path) } };
    const content = readFileSync(path);
    const kind = stats.mode & 0o100 ? "executable" : "file";
    return { state: { kind, blob: blobOf(content), mode: stats.mode & 0o777 }, content };
  } catch (error) {
    if (hasCode(error, "ENOENT") || hasCode(error, "ENOTDIR")) return { state: ABSENT };
    return { state: { kind: "unkept" } };
  }
}

export function realPathOf(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    if (!hasCode(error, "ENOENT") && !hasCode(error, "ENOTDIR")) return path;
    return join(realPathOf(dirname(path)), basename(path));
  }
}

export function isThereByName(folder: string, path: string) {
  let parent = folder;
  for (const name of path.split("/")) {
    try {
      if (!readdirSync(parent).includes(name)) return false;
    } catch {
      return false;
    }
    parent = join(parent, name);
  }
  return true;
}

export function caseTwins(paths: readonly string[]) {
  const byFolded = Map.groupBy(new Set(paths), (path) => path.toLowerCase());
  return new Set([...byFolded.values()].filter((names) => names.length > 1).flat());
}

export function linkedAbove(folder: string, path: string) {
  const parts = path.split("/");
  for (let length = 1; length < parts.length; length++) {
    const parent = parts.slice(0, length).join("/");
    if (lstatSync(join(folder, parent), { throwIfNoEntry: false })?.isSymbolicLink()) return parent;
  }
  return undefined;
}

async function removeEmptyParents(folder: string, path: string) {
  for (let parent = dirname(path); parent !== "."; parent = dirname(parent)) {
    try {
      await rmdir(join(folder, parent));
    } catch {
      return;
    }
  }
}

function placeOrReturn(temporary: string, target: string, taken: string | undefined) {
  try {
    place(temporary, target);
  } catch (error) {
    if (taken !== undefined) place(taken, target);
    throw error;
  }
}

export type Make = (temporary: string, replacedMode: number | undefined) => Promise<void>;

export type Replacement = { expected: Current; aside: Aside; make?: Make };

export async function replaceFile(folder: string, path: string, { expected, aside, make }: Replacement) {
  const target = join(folder, path);
  const temporary = join(dirname(target), `${TEMPORARY_PREFIX}${crypto.randomUUID()}`);
  const isExpected = (at: string) => {
    const { state } = readState(at);
    return state.kind !== "unkept" && isSameState(state, expected);
  };
  try {
    if (linkedAbove(folder, path) !== undefined || !isExpected(target)) return false;
    if (make) {
      const before = lstatSync(target, { throwIfNoEntry: false });
      if (before?.isDirectory()) await rmdir(target);
      await mkdir(dirname(target), { recursive: true });
      await make(temporary, before?.isFile() ? before.mode & 0o777 : undefined);
    }
    const isTaken = expected.kind !== "absent";
    if (isTaken) await mkdir(dirname(aside.to), { recursive: true, mode: 0o700 });
    using _swap = isTaken && make ? noteSwap(aside, { target, temporary }) : undefined;
    if (isTaken && !takeAside(target, aside, isExpected)) return false;
    if (!make) await removeEmptyParents(folder, path);
    else placeOrReturn(temporary, target, isTaken ? aside.to : undefined);
    return true;
  } finally {
    if (make) await rm(temporary, { force: true });
  }
}

export function writing(wanted: Present, content: Uint8Array, { keepsMode }: { keepsMode: boolean }): Make {
  return async (temporary, current) => {
    if (wanted.kind === "symlink") return symlink(Buffer.from(content), temporary);
    await writeFile(temporary, content, { mode: 0o600 });
    await chmod(temporary, modeFor(wanted, { current, keepsMode }));
  };
}

export function copying(source: string, { keepsMode }: { keepsMode: boolean }): Make {
  return async (temporary, current) => {
    if (lstatSync(source).isSymbolicLink()) return symlink(readlinkSync(source, { encoding: "buffer" }), temporary);
    await copyFile(source, temporary, constants.COPYFILE_FICLONE);
    if (keepsMode && current !== undefined) await chmod(temporary, current);
  };
}

function modeFor({ kind, mode }: Present, { current, keepsMode }: { current: number | undefined; keepsMode: boolean }) {
  if (mode !== undefined && (current === undefined || !keepsMode)) return mode;
  const base = current ?? 0o666 & ~process.umask();
  const executes = kind === "executable" ? (base & 0o444) >> 2 : 0;
  return (base & ~0o111) | executes;
}
