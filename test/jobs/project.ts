import { afterEach, beforeEach } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { openJobCopy } from "~/jobs/job-copy.ts";
import { planJob } from "~/jobs/plan.ts";
import { undoStore } from "~/undo/history.ts";

export function git(folder: string, ...args: string[]) {
  const who = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "init.defaultBranch=main"];
  const done = Bun.spawnSync(["git", ...who, ...args], { cwd: folder });
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString().trim();
}

export function useRepository() {
  let root = "";
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "slash-job-")));
    await mkdir(join(root, "home"));
    await mkdir(join(root, "app"));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  const home = () => join(root, "home");
  const folder = () => join(root, "app");
  const sessions = () => join(home(), "sessions");

  async function write(files: Record<string, string | Uint8Array>, into = folder()) {
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(into, path)), { recursive: true });
      await writeFile(join(into, path), content);
    }
  }

  const read = (path: string, from = folder()) => Bun.file(join(from, path)).text();

  async function repository(files: Record<string, string>) {
    git(folder(), "init", "--quiet");
    await write(files);
    git(folder(), "add", "--all");
    git(folder(), "commit", "--quiet", "-m", "start");
  }

  async function job(from = folder()) {
    const plan = await planJob({ folder: from, home: home(), isGlobal: false });
    if (plan.kind !== "copy") throw new Error(`No copy: ${plan.reason}`);
    const copy = await openJobCopy({ home: home(), plan, signal: new AbortController().signal });
    const run = { id: `job-${plan.name}`, folder: plan.original, session: "s", title: "the job", startedAt: 0 };
    const deliver = (mayAsk = true) =>
      copy.deliver({ undo: undoStore(sessions()), run, branch: "slash/task-1", mayAsk });
    return { ...copy, deliver, inCopy: plan.copy, work: plan.work };
  }

  async function delivered(changes: (copy: string) => Promise<unknown> | unknown, mine?: () => Promise<unknown>) {
    const started = await job();
    await changes(started.inCopy);
    await mine?.();
    const outcome = await started.deliver();
    return { ...started, ...outcome };
  }

  return { root: () => root, home, folder, sessions, write, read, repository, job, delivered };
}
