import { existsSync, lstatSync, realpathSync } from "node:fs";
import { readFile, readlink, rm } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { realest } from "~/sandbox/rule-files.ts";
import { isWithin } from "~/support/within.ts";
import { userGit } from "~/jobs/user-git.ts";
import { listed } from "~/undo/repository.ts";

const PATHS_AT_ONCE = 500;
const LEFT_LOCKS = ["index.lock", "gc.pid", "objects/maintenance.lock"];
const ATTEMPTS = 3;
const BETWEEN_ATTEMPTS_MS = 200;
const GONE = /^cp: (?:cannot (?:stat|open|access) )?'?(\/.+?)'?(?: for reading)?: No such file or directory$/;
const CLONING = process.platform === "darwin" ? ["-c", "-R", "-p"] : ["-a", "--reflink=auto"];

async function finished(command: string[], signal: AbortSignal) {
  const child = Bun.spawn(command, {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, LC_ALL: "C" },
  });
  const kill = () => child.kill("SIGKILL");
  signal.addEventListener("abort", kill, { once: true });
  try {
    const [found, complaint] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    const code = await child.exited;
    signal.throwIfAborted();
    return { code, found, complaint: complaint.trim() };
  } finally {
    signal.removeEventListener("abort", kill);
  }
}

const failure = (command: string[], complaint: string) =>
  new Error(complaint.split("\n")[0] || `${command[0]} did not finish`);

async function output(command: string[], signal: AbortSignal) {
  const { code, found, complaint } = await finished(command, signal);
  if (code !== 0) throw failure(command, complaint);
  return found;
}

function goneFrom(original: string, complaint: string) {
  const paths = complaint.split("\n").map((line) => GONE.exec(line)?.[1]);
  if (!paths.every((path) => path !== undefined && path !== original && isWithin(path, original))) return undefined;
  return paths.filter((path) => path !== undefined);
}

function isSpare(original: string, path: string) {
  const parts = relative(original, path).split(sep);
  return !parts.includes(".git") || path.endsWith(".lock");
}

async function copyTree(original: string, copy: string, signal: AbortSignal) {
  const command = ["cp", ...CLONING, original, copy];
  for (let attempt = 1; ; attempt++) {
    const { code, complaint } = await finished(command, signal);
    if (code === 0) return;
    const gone = goneFrom(original, complaint);
    if (gone?.every((path) => isSpare(original, path))) return;
    if (!gone || attempt === ATTEMPTS) throw failure(command, complaint);
    await rm(copy, { recursive: true, force: true });
    await Bun.sleep(BETWEEN_ATTEMPTS_MS);
  }
}

export async function cloneProject(original: string, copy: string, signal: AbortSignal) {
  await copyTree(original, copy, signal);
  if (lstatSync(join(copy, ".git"), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("its .git is a link");
  for (const lock of LEFT_LOCKS) await rm(join(copy, ".git", lock), { force: true });
  await cutOffNested(copy, signal);
  await refuseSharedRepository(copy);
}

async function targetOf(pointer: string) {
  try {
    const link = await readlink(pointer).catch(() => undefined);
    if (link !== undefined) return realpathSync(resolve(dirname(pointer), link));
    const named = /^gitdir: (.+)$/m.exec(await readFile(pointer, "utf8"))?.[1];
    return named === undefined ? undefined : realpathSync(resolve(dirname(pointer), named));
  } catch {
    return undefined;
  }
}

async function cutOffNested(copy: string, signal: AbortSignal) {
  const root = realpathSync(copy);
  const pointers = ["-name", ".git", "(", "-type", "f", "-o", "-type", "l", ")", "-print0"];
  const found = await output(
    ["find", root, "-mindepth", "2", "-name", "node_modules", "-prune", "-o", ...pointers],
    signal,
  );
  const shared = join(root, ".git", "worktrees");
  for (const pointer of found.split("\0").filter(Boolean)) {
    const target = await targetOf(pointer);
    if (target !== undefined && isWithin(target, root) && !isWithin(target, shared)) continue;
    await rm(pointer, { force: true });
    const made = await userGit(dirname(pointer), ["init", "--quiet", "--template="]);
    if (made.code !== 0) throw new Error(`${dirname(pointer)} could not be cut off: ${made.complaint}`);
  }
  await rm(shared, { recursive: true, force: true });
}

async function refuseSharedRepository(copy: string) {
  if (!existsSync(join(copy, ".git"))) return;
  const top = await userGit(copy, ["rev-parse", "--show-toplevel"]);
  if (top.code === 0 && realpathSync(top.output) !== realpathSync(copy)) {
    throw new Error("its git settings point outside the copy");
  }
}

async function skipTracked(folder: string, name: string) {
  const tracked = await userGit(folder, ["--literal-pathspecs", "ls-files", "-z", "--", name]);
  if (tracked.code !== 0) return;
  const paths = listed(tracked.output);
  for (let at = 0; at < paths.length; at += PATHS_AT_ONCE) {
    const some = paths.slice(at, at + PATHS_AT_ONCE);
    const done = await userGit(folder, ["update-index", "--skip-worktree", "--", ...some]);
    if (done.code !== 0) throw new Error(`${name} could not be left out of the copy: ${done.complaint}`);
  }
}

export async function leaveOut({ original, copy }: { original: string; copy: string }, paths: readonly string[]) {
  const root = realest(original);
  for (const path of paths) {
    const inside = relative(root, realest(path));
    if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || inside.split(sep).includes(".git"))
      continue;
    const target = join(copy, inside);
    if (!existsSync(target)) continue;
    await skipTracked(dirname(target), basename(target));
    await rm(target, { recursive: true, force: true });
  }
}
