import { existsSync, lstatSync, type Stats } from "node:fs";
import { chmod, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { hasCode } from "~/support/files.ts";
import { twoDigits } from "~/support/two-digits.ts";

export const KEPT_DAYS = 30;

const KEPT_MS = KEPT_DAYS * 24 * 60 * 60 * 1000;

export const keptFolder = (store: string, name: string) => join(store, "kept", name);

function localTime(now: Date) {
  const day = `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`;
  return `${day}T${twoDigits(now.getHours())}-${twoDigits(now.getMinutes())}-${twoDigits(now.getSeconds())}`;
}

export async function newKeptFolder(store: string) {
  const all = join(store, "kept");
  await mkdir(all, { recursive: true, mode: 0o700 });
  await chmod(all, 0o700);
  const time = localTime(new Date());
  for (let count = 1; ; count++) {
    const name = count === 1 ? time : `${time}-${count}`;
    try {
      await mkdir(keptFolder(store, name), { mode: 0o700 });
      return name;
    } catch (error) {
      if (!hasCode(error, "EEXIST")) throw error;
    }
  }
}

const isOld = ({ mtimeMs }: Stats) => Date.now() - mtimeMs > KEPT_MS;

export async function removeOldKept(store: string, stillNamed: ReadonlySet<string>) {
  const names = await readdir(join(store, "kept")).catch(() => []);
  const old = names.filter((name) => !stillNamed.has(name) && isOld(lstatSync(keptFolder(store, name))));
  for (const name of old) await rm(keptFolder(store, name), { recursive: true, force: true });
}

export const isStillKept = (store: string, name: string) => existsSync(keptFolder(store, name));
