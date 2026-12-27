import { existsSync, lstatSync, realpathSync } from "node:fs";
import { readFile, readlink, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isWithin } from "~/support/within.ts";
import { userGit } from "~/jobs/user-git.ts";

const CLONING = process.platform === "darwin" ? ["-c", "-R", "-p"] : ["-a", "--reflink=auto"];

async function output(command: string[], signal: AbortSignal) {
  const child = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const kill = () => child.kill("SIGKILL");
  signal.addEventListener("abort", kill, { once: true });
  try {
    const [found, complaint] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    if ((await child.exited) !== 0) throw new Error(complaint.trim().split("\n")[0] || `${command[0]} did not finish`);
    signal.throwIfAborted();
    return found;
  } finally {
    signal.removeEventListener("abort", kill);
  }
}

export async function cloneProject(original: string, copy: string, signal: AbortSignal) {
  await output(["cp", ...CLONING, original, copy], signal);
  if (lstatSync(join(copy, ".git"), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("its .git is a link");
  await rm(join(copy, ".git", "index.lock"), { force: true });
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
