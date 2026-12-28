import { existsSync, readdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Lists } from "~/sandbox/own-rules.ts";
import { gitSettings, socketPlaces } from "~/sandbox/places.ts";
import { type Copy, hiddenPlaces } from "~/sandbox/hidden.ts";
import { escaped, realest, RULES_FILE, ruleSpellings, spellings } from "~/sandbox/rule-files.ts";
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

export const isInside = (path: string, folders: readonly string[]) => folders.some((folder) => isWithin(path, folder));

type Wanted = {
  project: string | undefined;
  slashHome: string;
  reads?: string[];
  writes?: string[];
  home?: string;
  platform?: NodeJS.Platform;
  agent?: string;
  own?: Pick<Lists, "write" | "hide">;
  copy?: Copy;
};

function beside(folder: string, kept: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (!isWithin(kept, path)) return [path];
    return path === kept ? [] : beside(path, kept);
  });
}

function shutHome(slashHome: string, project: string | undefined, writable: string[]) {
  if (!isInside(realest(slashHome), writable)) return [];
  const isHoldingProject = project !== undefined && isWithin(realest(project), realest(slashHome));
  return isHoldingProject ? beside(realest(slashHome), realest(project)) : [slashHome];
}

const LATER_IN = {
  ".git": ["hooks", "config", "config.worktree"],
  ".claude": ["commands", "agents", "hooks", "skills", "settings.json", "settings.local.json"],
};

const RUNS_LATER = [
  ".vscode",
  ".idea",
  ...Object.entries(LATER_IN).flatMap(([folder, names]) => names.map((name) => `${folder}/${name}`)),
];

const IN_MODULES = ["hooks", "hooks/**", "config", "config.worktree"].map((name) => `.git/modules/**/${name}`);

const RUNS_LATER_PATH =
  /\/\.(vscode|idea)(\/|$)|\/\.git\/(.*\/)?(hooks(\/|$)|config(\.worktree)?$)|\/\.claude\/(.*\/)?((commands|agents|hooks|skills)(\/|$)|settings(\.local)?\.json$)/i;

function keptShut(folder: string, secret: readonly string[], isLinux: boolean) {
  const secrets = secret.filter((path) => isWithin(path, folder));
  const parts = folder.toLowerCase().split("/");
  const inside = Object.entries(LATER_IN).flatMap(([name, later]) => (parts.includes(name) ? later : []));
  const names = [...RUNS_LATER, ...NEVER_WRITABLE_NAMES, ...inside];
  if (!isLinux) {
    const nested = LATER_IN[".git"].map((name) => `.git/**/${name}`);
    const patterns = [...names, ...nested].map((name) => join(escaped(folder), "**", name));
    return { paths: secrets, patterns };
  }
  const later = [...RUNS_LATER, ...inside].map((name) => join(folder, name));
  const existing = [...NEVER_WRITABLE_NAMES.map((name) => join(folder, name)), ...secrets].filter((path) =>
    existsSync(path),
  );
  return { paths: [...gitSettings(folder), ...later, ...existing], patterns: [] };
}

export function rulesFor({ project, slashHome, reads = [], writes = [], own, copy, ...computer }: Wanted) {
  const { home = homedir(), platform = process.platform, agent = process.env.SSH_AUTH_SOCK } = computer;
  const isLinux = platform === "linux";
  const slashHomes = spellings([slashHome]);
  const secret = spellings([
    ...SECRET_PLACES.map((name) => join(home, name)),
    ...SLASH_SECRETS.map((name) => join(slashHome, name)),
  ]);
  const hidden = hiddenPlaces({ hide: own?.hide ?? [], slashHome, project, copy });
  const isHidden = (path: string) => hidden.by(path) !== undefined;
  const open = spellings([
    ...["config", "known_hosts"].map((name) => join(home, ".ssh", name)),
    ...(isLinux && agent ? [agent] : []),
    ...reads.filter((path) => !isInside(path, slashHomes)),
    ...(hidden.own === undefined ? [] : [hidden.own]),
  ]).filter((path) => !isHidden(path));
  const keys = spellings([join(home, ".ssh")]).filter(
    (folder) => !isHidden(folder) && !hidden.named.some((path) => path.endsWith(".pub") && dirname(path) === folder),
  );
  const rules = ruleSpellings(slashHome);

  const isOwn = (path: string) => isInside(path, slashHomes) || slashHomes.some((own) => isWithin(own, path));
  const opensSecret = (path: string) => isLinux && isInside(path, secret) && !isInside(path, open);

  function canAllow(path: string, access: Access) {
    if (isHidden(path) || (access === "write" && rules.includes(path))) return false;
    if (access === "read") return !isInside(path, slashHomes);
    const isProtected = NEVER_WRITABLE.test(path) || NEVER_WRITABLE_NAMES.includes(basename(path));
    const isNewLock = isLinux && path.endsWith(".lock") && !existsSync(path);
    return !isProtected && !isNewLock && !isOwn(path) && !opensSecret(path);
  }

  const isThere = (path: string) => !isLinux || existsSync(path);
  const granted = writes.filter((path) => canAllow(path, "write") && isThere(path));
  const isOpenable = (path: string) =>
    spellings([path]).every((one) => canAllow(one, "write") && !isInside(one, secret) && !RUNS_LATER_PATH.test(one));
  const wanted = own?.write ?? [];
  const added = wanted.filter(({ value }) => isOpenable(value) && isThere(value)).map(({ value }) => value);
  const ignored = wanted.filter(({ value }) => !isHidden(value) && !isOpenable(value));
  const shut = spellings(added).map((folder) => keptShut(folder, secret, isLinux));
  const ownFolder = project !== undefined && !isWithin(home, project) ? [project] : [];
  const temporary = spellings(["/tmp", tmpdir()]);
  const caches = CACHES.map((cache) => join(home, cache));
  const writable = spellings([...ownFolder, ...temporary, ...caches, ...granted, ...added]).filter(
    (path) => !isHidden(path),
  );
  const sockets = isLinux ? socketPlaces(home, temporary, join(slashHome, "_tasks")) : [];
  const isElsewhere = project !== undefined && realest(project) !== realest(process.cwd());
  const repositories = isElsewhere ? ownFolder.flatMap((folder) => gitSettings(folder)) : [];
  const modules = isLinux
    ? ownFolder.flatMap((folder) => gitSettings(folder).filter((path) => path.includes("/.git/modules/")))
    : [];
  const moduled = isLinux ? [] : spellings([...ownFolder, ...added]);
  const inCopy = copy ? spellings([copy.copy]) : [];
  const isSlashWritable =
    isInside(realest(slashHome), writable) || (project !== undefined && isWithin(realest(project), realest(slashHome)));
  return {
    writable,
    secret,
    open,
    hidden,
    ignored,
    canAllow,
    filesystem: {
      denyRead: [...secret, ...sockets, ...hidden.named, ...hidden.stores],
      allowRead: open,
      allowWrite: writable,
      denyWrite: [
        ...spellings([...shutHome(slashHome, project, writable), ...repositories]),
        ...rules.filter((path) => existsSync(path) || (isLinux ? isSlashWritable : slashHomes.includes(dirname(path)))),
        ...hidden.named.filter((path) => isThere(path) || isInside(path, inCopy)),
        ...modules,
        ...shut.flatMap(({ paths }) => paths),
      ],
      patterns: {
        denyRead: isLinux ? [] : hidden.patterns,
        allowRead: keys.map((folder) => join(escaped(folder), "*.pub")),
        denyWrite: [
          ...(isLinux ? [] : slashHomes.map((folder) => join(escaped(folder), "*", RULES_FILE))),
          ...shut.flatMap(({ patterns }) => patterns),
          ...moduled.flatMap((folder) => IN_MODULES.map((name) => join(escaped(folder), "**", name))),
        ],
      },
    },
  };
}

export type Rules = ReturnType<typeof rulesFor>;
