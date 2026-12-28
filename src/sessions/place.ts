import { mkdir, realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { Home } from "~/config/home.ts";
import { describeFolder } from "~/sessions/folder.ts";

const GLOBAL_DIRECTORY = "_global";

export type PlaceKind = "folder" | "global";

export const globalDirectory = (home: Pick<Home, "directory">) => join(home.directory, GLOBAL_DIRECTORY);

export const isGlobalSession = (session: string) => basename(dirname(session)) === GLOBAL_DIRECTORY;

export function placeKindOf(session: string, home: Home): PlaceKind {
  return dirname(session) === globalDirectory(home) ? "global" : "folder";
}

export async function describePlace(kind: PlaceKind, path: string, home: Home) {
  switch (kind) {
    case "folder":
      return { kind, ...(await describeFolder(path, home)) };
    case "global": {
      const sessions = globalDirectory(home);
      await mkdir(sessions, { recursive: true, mode: 0o700 });
      return { kind, cwd: await realpath(path), sessions, lockFile: join(sessions, "run.lock") };
    }
  }
}

export type Place = Awaited<ReturnType<typeof describePlace>>;
