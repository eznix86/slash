import { mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { claimFile } from "~/support/claim-file.ts";
import type { Home } from "~/config/home.ts";

export function folderName(path: string) {
  return (
    path
      .toLowerCase()
      .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
      .replace(/^-|-$/g, "") || "root"
  );
}

export async function describeFolder(path: string, home: Home) {
  const cwd = await realpath(path);
  const sessions = await ownDirectory(home, cwd);
  return { cwd, sessions, lockFile: join(sessions, "run.lock") };
}

async function ownDirectory(home: Home, cwd: string) {
  const name = folderName(cwd);
  for (let number = 1; ; number++) {
    const directory = join(home.directory, number === 1 ? name : `${name}-${number}`);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (claimFile(join(directory, "folder"), cwd) === cwd) return directory;
  }
}

export type Folder = Awaited<ReturnType<typeof describeFolder>>;
