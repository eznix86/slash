import { mkdir, rm, rmdir, stat, utimes, writeFile } from "node:fs/promises";
import { hasCode } from "~/support/files.ts";

type Place = { path: string; isFolder?: boolean };

const CANNOT_BE_MADE = ["EACCES", "EPERM", "EROFS", "ENOENT", "ENOTDIR"];
const UNTOUCHED = new Date(0);

async function removeUnused({ path, isFolder }: Place, hasSucceeded: boolean) {
  if (isFolder) {
    if (!hasSucceeded) await rmdir(path).catch(() => {});
    return;
  }
  const found = await stat(path).catch(() => undefined);
  if (found?.size === 0 && found.mtimeMs === 0) await rm(path, { force: true });
}

export function placeholders() {
  const made: Place[] = [];
  return {
    async make(place: Place) {
      try {
        if (place.isFolder) await mkdir(place.path);
        else {
          await writeFile(place.path, "", { flag: "wx" });
          await utimes(place.path, UNTOUCHED, UNTOUCHED);
        }
        made.push(place);
      } catch (error) {
        if (CANNOT_BE_MADE.some((code) => hasCode(error, code))) return false;
        if (!hasCode(error, "EEXIST")) throw error;
      }
      return true;
    },
    async clear(hasSucceeded: boolean) {
      for (const place of made) await removeUnused(place, hasSucceeded);
    },
  };
}
