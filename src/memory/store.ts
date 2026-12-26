import { mkdir, readFile, readlink, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { shownPath } from "~/config/home.ts";
import { applied, type Change, forInstructions, notesIn } from "~/memory/notes.ts";
import { hasCode, readIfPresent, replaceFile } from "~/support/files.ts";
import { waitForLock } from "~/support/lock.ts";

export type MemoryFile = ReturnType<typeof openMemoryFile>;

export type Memory =
  { kind: "folder"; folder: MemoryFile; global: MemoryFile } | { kind: "global"; global: MemoryFile };

type Directories =
  { kind: "folder"; directory: string; globalDirectory: string } | { kind: "global"; globalDirectory: string };

export function openMemory(directories: Directories): Memory {
  const global = openMemoryFile(directories.globalDirectory);
  if (directories.kind === "global") return { kind: "global", global };
  return { kind: "folder", folder: openMemoryFile(directories.directory), global };
}

export function openMemoryFile(directory: string) {
  const path = join(directory, "memory.md");
  const edited = join(directory, "memory.edited");

  async function text() {
    let bytes: Uint8Array;
    try {
      bytes = await readFile(path);
    } catch (error) {
      if (hasCode(error, "ENOENT")) return "";
      throw error;
    }
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new Error(`${shownPath(path)} is not valid UTF-8. Fix it to use the memory.`);
    }
  }

  const notes = async () => notesIn(await text());

  return {
    path,
    notes,
    async forInstructions() {
      return forInstructions(await text());
    },
    editedByUser: () => readIfPresent(edited),
    async change(change: Change, { isByUser = false } = {}) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const target = await linkedTo(path);
      using _lock = await waitForLock(target.replace(/(\.md)?$/, ".lock"));
      const before = await text();
      const after = applied(before, change, new Date().toLocaleDateString("sv"));
      const isChanged = after !== before;
      if (isChanged) await replaceFile(target, after, { mode: await modeOf(target) });
      if (isChanged && isByUser) await writeFile(edited, crypto.randomUUID(), { mode: 0o600 });
      return { notes: notesIn(after), isChanged };
    },
  };
}

async function linkedTo(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
  }
  const next = await nextLink(path);
  if (next !== undefined) return linkedTo(resolve(dirname(path), next));
  return join(await realpath(dirname(path)), basename(path));
}

async function nextLink(path: string) {
  try {
    return await readlink(path);
  } catch (error) {
    if (!hasCode(error, "ENOENT") && !hasCode(error, "EINVAL")) throw error;
    return undefined;
  }
}

async function modeOf(path: string) {
  try {
    return (await stat(path)).mode & 0o777;
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
    return undefined;
  }
}
