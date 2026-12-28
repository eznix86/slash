import { chmod, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { claimFile } from "~/support/claim-file.ts";

export const homeDirectory = () => resolve(process.env.SLASH_HOME || join(homedir(), ".slash"));

export async function openHome() {
  const directory = homeDirectory();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  return {
    directory,
    authFile: join(directory, "auth.json"),
    authLockFile: join(directory, "auth.lock"),
    searchKeysFile: join(directory, "search-keys.json"),
    searchKeysLockFile: join(directory, "search-keys.lock"),
    searchPausesFile: join(directory, "search-pauses.json"),
    searchPausesLockFile: join(directory, "search-pauses.lock"),
    settingsFile: join(directory, "settings.json"),
    settingsLockFile: join(directory, "settings.lock"),
    allowedFile: join(directory, "allowed.json"),
    allowedLockFile: join(directory, "allowed.lock"),
    machinesFile: join(directory, "machines.json"),
    machinesLockFile: join(directory, "machines.lock"),
    instructionsFile: join(directory, "AGENTS.md"),
    deviceId: () => claimFile(join(directory, "device-id"), crypto.randomUUID()),
  };
}

export function shownPath(path: string) {
  return process.env.SLASH_HOME ? path : path.replace(homedir(), "~");
}

export function underHome(path: string) {
  const home = homedir();
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

export type Home = Awaited<ReturnType<typeof openHome>>;
