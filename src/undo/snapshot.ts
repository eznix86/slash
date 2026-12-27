import { accessSync, constants, existsSync, lstatSync, realpathSync, type Stats } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { TEMPORARY_PREFIX } from "~/undo/aside.ts";
import { caseTwins, isThereByName, MOST_BYTES } from "~/undo/file-state.ts";
import { type GitOptions, type Repository, repositoryExcludes, userExcludes } from "~/undo/repository.ts";

export type Limits = { files: number; milliseconds: number };

export const LIMITS: Limits = { files: 20_000, milliseconds: 2500 };

export type Skipped = Record<string, string>;

export type Place = { workTree: string; prefix: string };

export type Modes = Record<string, number>;

export type Snapshot = Place & { tree: string; skipped: Skipped; modes: Modes; covered: string[] };

export type Taken = { kind: "taken"; snapshot: Snapshot } | { kind: "tooMany" } | { kind: "tooSlow" };

export type SnapshotRequest = {
  folder: string;
  hidden: string;
  limits: Limits;
  startedAt?: Place;
  tracked?: readonly string[];
  exactNames?: boolean;
};

const inside = (folder: string, path: string) => path === folder || path.startsWith(`${folder}${sep}`);

export function coversWholeFolder(folder: string) {
  const home = realpathSync(homedir());
  return !inside(folder.endsWith(sep) ? folder.slice(0, -1) : folder, home);
}

export async function workTreeOf(repository: Repository, folder: string): Promise<Place> {
  const home = realpathSync(homedir());
  for (let root = folder; root !== home && dirname(root) !== root; root = dirname(root)) {
    if (!existsSync(join(root, ".git"))) continue;
    const prefix = relative(root, folder);
    if (!prefix) break;
    await writeExclusions(repository, root);
    const excludes = await userExcludes(root);
    const ignored = await repository.run(["check-ignore", "--quiet", "--no-index", prefix], {
      workTree: root,
      excludes,
    });
    return ignored.code === 0 ? { workTree: folder, prefix: "" } : { workTree: root, prefix: `${prefix}/` };
  }
  return { workTree: folder, prefix: "" };
}

export async function writeExclusions(repository: Repository, workTree: string) {
  const lines = [await repositoryExcludes(workTree), "node_modules", `${TEMPORARY_PREFIX}*`, ""];
  await writeFile(join(repository.directory, "info", "exclude"), lines.join("\n"));
}

const listed = (output: string) => output.split("\0").filter(Boolean);

type Sorted = { added: string[]; removed: string[]; skipped: Skipped; modes: Modes };

const FILES_BETWEEN_PAUSES = 500;
const USUAL_MODES = [0o644, 0o755];

async function sortOut(workTree: string, paths: Set<string>, changed: ReadonlySet<string>, exactNames: boolean) {
  const twins = exactNames ? caseTwins([...paths]) : new Set<string>();
  const sorted: Sorted = { added: [], removed: [], skipped: {}, modes: {} };
  const folders = new Map<string, boolean>();
  function isFolder(path: string): boolean {
    if (path === ".") return true;
    let known = folders.get(path);
    if (known === undefined) {
      const stats = lstatSync(join(workTree, path), { throwIfNoEntry: false });
      known = stats?.isDirectory() === true && isFolder(dirname(path));
      folders.set(path, known);
    }
    return known;
  }
  let seen = 0;
  for (const path of paths) {
    if (++seen % FILES_BETWEEN_PAUSES === 0) await Bun.sleep(0);
    const full = join(workTree, path);
    const isRenamed = twins.has(path) && !isThereByName(workTree, path);
    const stats = !isRenamed && isFolder(dirname(path)) ? lstatSync(full, { throwIfNoEntry: false }) : undefined;
    if (stats?.isFile() && !USUAL_MODES.includes(stats.mode & 0o777)) sorted.modes[path] = stats.mode & 0o777;
    if (!changed.has(path)) continue;
    if (!stats || (!stats.isFile() && !stats.isSymbolicLink())) sorted.removed.push(path);
    else if (stats.isFile() && (stats.size > MOST_BYTES || !isReadable(full, stats))) {
      sorted.removed.push(path);
      sorted.skipped[path] = `${stats.size}:${stats.mtimeMs}`;
    } else sorted.added.push(path);
  }
  return sorted;
}

function isReadable(path: string, { uid, mode }: Stats) {
  if (uid === process.getuid?.()) return (mode & 0o400) !== 0;
  try {
    accessSync(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

async function indexFor(repository: Repository, workTree: string) {
  const index = join(repository.directory, "index");
  const indexed = join(repository.directory, "indexed-folder");
  if ((await readFile(indexed, "utf8").catch(() => undefined)) !== workTree) {
    await rm(index, { force: true });
    await writeFile(indexed, workTree);
  }
  return index;
}

class TooSlow extends Error {}

function timed(repository: Repository, milliseconds: number) {
  const deadline = performance.now() + milliseconds;
  return async (args: string[], options: GitOptions, accepted = [0]) => {
    const left = Math.round(deadline - performance.now());
    if (left <= 0) throw new TooSlow();
    const { code, output, complaint } = await repository.run(args, { ...options, milliseconds: left });
    if (accepted.includes(code)) return new TextDecoder().decode(output);
    if (performance.now() >= deadline) throw new TooSlow();
    throw new Error(`git ${args[0]} failed: ${complaint.trim().split("\n")[0] || `exit ${code}`}`);
  };
}

type Git = ReturnType<typeof timed>;

const BYTES_PER_CALL = 100_000;

function batches(args: string[]) {
  const all: string[][] = [];
  let bytes = BYTES_PER_CALL;
  for (const arg of args) {
    bytes += Buffer.byteLength(arg) + 1;
    if (bytes > BYTES_PER_CALL) {
      all.push([]);
      bytes = Buffer.byteLength(arg) + 1;
    }
    all.at(-1)!.push(arg);
  }
  return all;
}

async function ignoredIn(git: Git, scope: string[], at: GitOptions) {
  const list = async (paths: string[], flags: string[]) =>
    listed(await git(["ls-files", "-z", "-o", "-i", "--exclude-standard", ...flags, "--", ...paths], at));
  const found = await list(scope, ["--directory"]);
  const folders = found.filter((path) => path.endsWith("/") && !`/${path}`.includes("/node_modules/"));
  if (folders.length === 0) return found;
  const input = folders.map((path) => `${path}\0`).join("");
  const whole = new Set(listed(await git(["check-ignore", "-z", "--no-index", "--stdin"], { ...at, input }, [0, 1])));
  const partly = folders.filter((path) => !whole.has(path));
  if (partly.length === 0) return found;
  const inPart = new Set(partly);
  const inside: string[] = [];
  for (const batch of batches(partly.map((path) => `:(literal)${path}`))) inside.push(...(await list(batch, [])));
  return [...found.filter((path) => !inPart.has(path)), ...inside];
}

export async function takeSnapshot(repository: Repository, request: SnapshotRequest): Promise<Taken> {
  const removeHalfPacks = await repository.halfPackRemover();
  try {
    return await snapshotWithin(repository, request);
  } catch (error) {
    await removeHalfPacks();
    if (error instanceof TooSlow) return { kind: "tooSlow" };
    throw error;
  }
}

async function snapshotWithin(repository: Repository, request: SnapshotRequest): Promise<Taken> {
  const { folder, hidden, limits, startedAt, tracked = [], exactNames = false } = request;
  const { workTree, prefix } = startedAt ?? (await workTreeOf(repository, folder));
  const index = await indexFor(repository, workTree);
  const git = timed(repository, limits.milliseconds);
  await rm(`${index}.lock`, { force: true });
  await writeExclusions(repository, workTree);
  const scope = prefix ? [`:(literal)${prefix}`] : [];
  const at = { workTree, index, excludes: await userExcludes(workTree) };
  const list = async (args: string[]) =>
    listed(await git(["ls-files", "-z", ...args, "--exclude-standard", "--", ...scope], at));
  const [tagged, ignored] = await Promise.all([
    list(["-t", "--cached", "--others", "--modified", "--deleted"]),
    startedAt ? [] : ignoredIn(git, scope, at),
  ]);
  const paths = new Set<string>();
  const changed = new Set<string>();
  const nested: string[] = [];
  for (const line of tagged) {
    const path = line.slice(2);
    if (path.endsWith("/")) nested.push(path);
    else if (!`/${path}`.includes("/node_modules/") && !inside(hidden, join(workTree, path))) {
      paths.add(path);
      if (!line.startsWith("H")) changed.add(path);
    }
  }
  for (const path of tracked) {
    paths.add(path);
    changed.add(path);
  }
  if (exactNames) {
    for (const path of caseTwins([...paths])) if (!isThereByName(workTree, path)) changed.add(path);
  }
  if (paths.size > limits.files) return { kind: "tooMany" };
  const { added, removed, skipped, modes } = await sortOut(workTree, paths, changed, exactNames);
  async function update(flags: string[], files: string[]) {
    if (files.length === 0) return;
    const input = files.map((path) => `${path}\0`).join("");
    await git(["update-index", ...flags, "-z", "--stdin"], { ...at, input, packed: true });
  }
  await update(["--force-remove"], removed);
  await update(["--add", "--remove", "--replace"], added);
  if (!startedAt) await update(["--force-remove"], await list(["--cached", "--ignored"]));
  const tree = (await git(["write-tree"], at)).trim();
  const covered = [...ignored, ...nested];
  return { kind: "taken", snapshot: { tree, workTree, prefix, skipped, modes, covered } };
}
