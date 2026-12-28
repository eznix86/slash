import { existsSync, readdirSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { gitSettings, socketPlaces } from "~/sandbox/places.ts";
import { SECRET_PLACES, SLASH_SECRETS } from "~/support/secret-places.ts";
import { isWithin } from "~/support/within.ts";
import type { Access } from "~/sandbox/types.ts";

const CACHES = [
  ".cache",
  ".bun/install/cache",
  ".npm",
  ".yarn",
  ".pnpm-store",
  "Library/Caches",
  "Library/pnpm",
  ".cargo/registry",
  ".cargo/git",
  "go/pkg",
  ".gradle/caches",
  ".m2/repository",
  ".composer/cache",
];

const NEVER_WRITABLE = /\/(\.git\/(hooks(\/|$)|config$)|\.vscode(\/|$)|\.idea(\/|$)|\.claude\/(commands|agents)(\/|$))/;
const NEVER_WRITABLE_NAMES = [
  ".gitconfig",
  ".gitmodules",
  ".bashrc",
  ".bash_profile",
  ".zshrc",
  ".zprofile",
  ".profile",
  ".ripgreprc",
  ".mcp.json",
];

const real = (path: string) => (existsSync(path) ? realpathSync(path) : path);

const spellings = (paths: string[]) => [...new Set(paths.flatMap((path) => [path, real(path)]))];

export const isInside = (path: string, folders: readonly string[]) => folders.some((folder) => isWithin(path, folder));

type Wanted = {
  project: string | undefined;
  slashHome: string;
  reads?: string[];
  writes?: string[];
  home?: string;
  platform?: NodeJS.Platform;
  agent?: string;
};

function beside(folder: string, kept: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (!isWithin(kept, path)) return [path];
    return path === kept ? [] : beside(path, kept);
  });
}

function shutHome(slashHome: string, project: string | undefined, writable: string[]) {
  if (!isInside(real(slashHome), writable)) return [];
  const isHoldingProject = project !== undefined && isWithin(real(project), real(slashHome));
  return isHoldingProject ? beside(real(slashHome), real(project)) : [slashHome];
}

export function rulesFor({ project, slashHome, reads = [], writes = [], ...computer }: Wanted) {
  const { home = homedir(), platform = process.platform, agent = process.env.SSH_AUTH_SOCK } = computer;
  const isLinux = platform === "linux";
  const slashHomes = spellings([slashHome]);
  const secret = spellings([
    ...SECRET_PLACES.map((name) => join(home, name)),
    ...SLASH_SECRETS.map((name) => join(slashHome, name)),
  ]);
  const open = spellings([
    ...["config", "known_hosts", "*.pub"].map((name) => join(home, ".ssh", name)),
    ...(isLinux && agent ? [agent] : []),
    ...reads.filter((path) => !isInside(path, slashHomes)),
  ]);

  const isOwn = (path: string) => isInside(path, slashHomes) || slashHomes.some((own) => isWithin(own, path));
  const opensSecret = (path: string) => isLinux && isInside(path, secret) && !isInside(path, open);

  function canAllow(path: string, access: Access) {
    if (access === "read") return !isInside(path, slashHomes);
    const isProtected = NEVER_WRITABLE.test(path) || NEVER_WRITABLE_NAMES.includes(basename(path));
    const isNewLock = isLinux && path.endsWith(".lock") && !existsSync(path);
    return !isProtected && !isNewLock && !isOwn(path) && !opensSecret(path);
  }

  const granted = writes.filter((path) => canAllow(path, "write") && (!isLinux || existsSync(path)));
  const ownFolder = project !== undefined && !isWithin(home, project) ? [project] : [];
  const temporary = spellings(["/tmp", tmpdir()]);
  const caches = CACHES.map((cache) => join(home, cache));
  const writable = spellings([...ownFolder, ...temporary, ...caches, ...granted]);
  const sockets = isLinux ? socketPlaces(home, temporary, join(slashHome, "_tasks")) : [];
  const isElsewhere = project !== undefined && real(project) !== real(process.cwd());
  const repositories = isElsewhere ? ownFolder.flatMap((folder) => gitSettings(folder)) : [];
  return {
    writable,
    secret,
    open,
    canAllow,
    filesystem: {
      denyRead: [...secret, ...sockets],
      allowRead: open,
      allowWrite: writable,
      denyWrite: spellings([...shutHome(slashHome, project, writable), ...repositories]),
    },
  };
}

export type Rules = ReturnType<typeof rulesFor>;
