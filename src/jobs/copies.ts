import { chmodSync, lstatSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const DIRECTORY = "_copies";
const COPY_NAME = /^[0-9a-f]{8}$/;
const UNOWNED_AFTER_MS = 24 * 60 * 60 * 1000;

export const isCopyName = (name: string) => COPY_NAME.test(name);

export const copiesDirectory = (home: string) => join(home, DIRECTORY);

export const newCopyName = () => crypto.randomUUID().slice(0, 8);

export function copyDirectory(home: string, name: string) {
  if (!isCopyName(name)) throw new Error(`Not the name of a copy: ${name}`);
  return join(copiesDirectory(home), name);
}

export function makeCopyDirectory(home: string, name: string) {
  const directory = copyDirectory(home, name);
  mkdirSync(copiesDirectory(home), { recursive: true, mode: 0o700 });
  chmodSync(copiesDirectory(home), 0o700);
  mkdirSync(directory, { mode: 0o700 });
  chmodSync(directory, 0o700);
  return directory;
}

const isDirectory = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

export function removeCopy(home: string, name: string) {
  if (!isCopyName(name) || !isDirectory(copiesDirectory(home))) return;
  const directory = copyDirectory(home, name);
  if (!isDirectory(directory)) return;
  try {
    rmSync(directory, { recursive: true, force: true });
  } catch {
    return;
  }
}

export function removeUnownedCopies(home: string, owned: ReadonlySet<string>) {
  if (!isDirectory(copiesDirectory(home))) return;
  for (const name of readdirSync(copiesDirectory(home))) {
    if (!isCopyName(name) || owned.has(name)) continue;
    const found = lstatSync(copyDirectory(home, name), { throwIfNoEntry: false });
    if (found && Date.now() - found.mtimeMs > UNOWNED_AFTER_MS) removeCopy(home, name);
  }
}
