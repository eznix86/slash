import { existsSync, lstatSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Word } from "~/agent/risk/shell.ts";

export type Target =
  { kind: "path"; path: string; written: string; word: Word } | { kind: "scratch" } | { kind: "unknown"; word: Word };

export type At = { kind: "known"; folder: string } | { kind: "lost" } | { kind: "elsewhere" };

export type Folders = { cwd: string; isGlobal: boolean; made: ReadonlySet<string> };

const MANY_FILES = 20;
const MOST_ASKED = 1000;
const LINKS_FOLLOWED = 20;
const REPOSITORY_DEPTH = 3;

const REGENERATED = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  "tmp",
  "__pycache__",
  ".venv",
  "venv",
  ".tox",
  ".cache",
  ".parcel-cache",
  ".svelte-kit",
  ".next",
  ".nuxt",
  ".turbo",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".DS_Store",
  "test-results",
  "playwright-report",
]);

const LOCK_FILES = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
]);

export const isRegeneratedName = (name: string) => REGENERATED.has(name) || name.endsWith(".tsbuildinfo");

const isRelockable = (path: string) =>
  LOCK_FILES.has(basename(path)) && existsSync(join(dirname(path), "node_modules"));

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(real(parent), basename(path));
  }
}

export const isUnder = (path: string, folder: string) => path === folder || path.startsWith(`${folder}${sep}`);

const MAC_TEMPORARY = process.platform === "darwin" ? ["/private/tmp", "/var/folders", "/private/var/folders"] : [];

const temporaryFolders = () =>
  [tmpdir(), "/tmp", ...MAC_TEMPORARY, process.env.TMPDIR]
    .filter((folder) => folder !== undefined)
    .map((folder) => real(resolve(folder)));

export const isTemporary = (path: string) =>
  temporaryFolders().some((folder) => isUnder(path, folder) && path !== folder);

export const isSink = (path: string) => /^\/dev\/(null|stdout|stderr|tty|fd\/\d+)$/.test(path);

export function isInside(path: string, { cwd, isGlobal }: Folders) {
  if (isSink(path) || (!isGlobal && isUnder(path, real(cwd)))) return true;
  return isTemporary(path);
}

export function toolPath(path: string, cwd: string) {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return resolve(cwd, path.startsWith("file://") ? fileURLToPath(path) : path);
}

function repositoryOf(folder: string): string | undefined {
  if (existsSync(join(folder, ".git"))) return folder;
  const parent = dirname(folder);
  return parent === folder ? undefined : repositoryOf(parent);
}

export function targetOf(word: Word, cwd: string | undefined, variables: ReadonlyMap<string, Word>): Target {
  const name = /^\$\{?([A-Za-z_]\w*)/.exec(word.text)?.[1];
  const whole = /^\$(\{[A-Za-z_]\w*\}|[A-Za-z_]\w*)/.exec(word.text)?.[0];
  const value = name === undefined ? undefined : variables.get(name);
  if (value?.inner.some((command) => command.words[0]?.text === "mktemp")) return { kind: "scratch" };
  if (word.inner.some((command) => command.words[0]?.text === "mktemp")) return { kind: "scratch" };
  if (name === "TMPDIR") return { kind: "scratch" };
  let text = word.text.replace(/^~(?=\/|$)/, homedir()).replace(/^\$\{?HOME\}?(?=\/|$)/, homedir());
  if (cwd !== undefined) {
    text = text.replace(/^(\$\{?PWD\}?|\$\(pwd\))(?=\/|$)/, cwd);
    const root = repositoryOf(cwd);
    if (root) text = text.replace(/^\$\(git rev-parse --show-toplevel\)(?=\/|$)/, root);
  }
  if (value && !value.isDynamic && whole) text = value.text + word.text.slice(whole.length);
  const isUnplaced = cwd === undefined && !text.startsWith("/");
  const isUnlisted = word.isDynamic && text.includes("{");
  if (text.includes("$") || text.startsWith("~") || isUnplaced || isUnlisted) return { kind: "unknown", word };
  const written = text.startsWith("/") ? text : `${cwd ?? ""}/${text}`;
  return { kind: "path", path: physical(written), written, word };
}

type Cwd = { cwd: string | undefined; variables: ReadonlyMap<string, Word> };

export const START_FOLDER = "/start folder of the machine";

export const isScratchThere = (path: string, { onMachine }: { onMachine: boolean }) =>
  isSink(path) || (onMachine ? /^\/(var\/)?tmp\//.test(path) : isUnder(path, "/tmp"));

export const placesOf = (words: Word[], { cwd, variables }: Cwd) =>
  words.map((word) => targetOf(word, cwd, variables)).filter((target) => target.kind === "path");

export function isFreeRemotely(word: Word, { cwd, variables, onMachine }: Cwd & { onMachine: boolean }) {
  const target = targetOf(word, cwd?.startsWith(START_FOLDER) ? undefined : cwd, variables);
  if (target.kind === "scratch") return true;
  return target.kind === "path" && isScratchThere(resolve(target.written), { onMachine });
}

const linkAt = (path: string) => {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : undefined;
  } catch {
    return undefined;
  }
};

export function followed(path: string, links = 0): string {
  if (isSink(path)) return path;
  const parent = dirname(path);
  if (parent === path) return path;
  const placed = join(followed(parent, links), basename(path));
  if (isSink(placed) || isUnder(placed, "/proc")) return placed;
  const link = linkAt(placed);
  if (link === undefined || links >= LINKS_FOLLOWED) return existsSync(placed) ? realpathSync(placed) : placed;
  return followed(resolve(dirname(placed), link), links + 1);
}

const parentOf = (path: string) => dirname(linkAt(path) === undefined ? path : followed(path));

export const physical = (path: string) =>
  path.split(sep).reduce((at, segment) => (segment === ".." ? parentOf(at) : join(at, segment)), sep);

export const unfollowed = (path: string) => join(followed(dirname(path)), basename(path));

export async function gitLines(cwd: string, args: string[]) {
  const child = Bun.spawn(["git", "-C", cwd, ...args], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  return code === 0 ? out.split("\0").filter(Boolean) : undefined;
}

const isThere = (path: string) => existsSync(path) || linkAt(path) !== undefined;

const namesIn = (folder: string) => {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
};

function step(folder: string, segment: string): string[] {
  const written = join(folder, segment);
  if (!/[*?[]/.test(segment)) return isThere(written) ? [written] : [];
  const pattern = new Bun.Glob(segment);
  const isHiddenAsked = segment.startsWith(".");
  const globbed = namesIn(folder)
    .filter((name) => (isHiddenAsked || !name.startsWith(".")) && pattern.match(name))
    .map((name) => join(folder, name));
  return isThere(written) ? [...new Set([written, ...globbed])] : globbed;
}

export function matched(path: string) {
  return path
    .split(sep)
    .filter(Boolean)
    .reduce<string[]>((folders, segment) => folders.flatMap((folder) => step(folder, segment)), [sep]);
}

function holdsRepository(folder: string, depth = 0): boolean {
  if (basename(folder) === ".git") return true;
  if (depth >= REPOSITORY_DEPTH || !lstatSync(folder).isDirectory()) return false;
  return namesIn(folder).some(
    (name) => name !== "node_modules" && name !== "target" && holdsRepository(join(folder, name), depth + 1),
  );
}

function settled(path: string, { cwd, isGlobal, made }: Folders) {
  if (made.has(path)) return "kept";
  const home = followed(cwd);
  const isWithin = isUnder(path, home);
  if (isTemporary(path) && !isWithin && !isUnder(home, path)) return "kept";
  if (isGlobal || !isWithin || path === home || path.split(sep).includes(".git")) return "lost";
  if (holdsRepository(path)) return "lost";
  const isRebuilt = isRelockable(path) || relative(home, path).split(sep).some(isRegeneratedName);
  return isRebuilt ? "kept" : "ask git";
}

async function listed(repository: string, paths: string[]) {
  const names = paths.map((path) => relative(repository, path) || ".");
  const lines = await gitLines(repository, [
    "--literal-pathspecs",
    "ls-files",
    "-z",
    "-t",
    "--cached",
    "--others",
    "--modified",
    "--",
    ...names,
  ]);
  return lines?.map((line) => ({ tag: line[0]!, file: join(repository, line.slice(2)) }));
}

async function trackedIn(paths: string[], { cwd, made }: Folders) {
  const home = followed(cwd);
  const isOwn = (file: string) => relative(home, file).split(sep).some(isRegeneratedName) || made.has(file);
  const tracked = new Set<string>();
  const repositories = Map.groupBy(paths, (path) => repositoryOf(lstatSync(path).isDirectory() ? path : dirname(path)));
  for (const [repository, within] of repositories) {
    const files = repository === undefined ? undefined : await listed(repository, within);
    if (!files || files.some(({ tag, file }) => (tag === "?" || tag === "C") && !isOwn(file))) return undefined;
    for (const { tag, file } of files) if (tag !== "?") tracked.add(file);
  }
  return tracked.size;
}

export async function areBroughtBack(paths: string[], folders: Folders) {
  const asked: string[] = [];
  for (const path of paths) {
    const state = settled(path, folders);
    if (state === "lost") return false;
    if (state === "ask git") asked.push(path);
  }
  if (asked.length > MOST_ASKED) return false;
  const tracked = await trackedIn(asked, folders);
  return tracked !== undefined && tracked <= MANY_FILES;
}

export async function loses(targets: Target[], folders: Folders) {
  const found = new Set<string>();
  for (const target of targets) {
    if (target.kind === "scratch") continue;
    if (target.kind === "unknown") return true;
    const path = target.word.text.endsWith("/") ? followed(target.path) : unfollowed(target.path);
    if (isSink(target.path)) continue;
    if (process.platform === "linux" && isUnder(path, "/proc") && !isSink(path)) return true;
    if (!isSink(path)) for (const match of matched(path)) found.add(match);
  }
  return !(await areBroughtBack([...found], folders));
}
