import { existsSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { userGit } from "~/jobs/user-git.ts";

const CLONING = process.platform === "darwin" ? ["-c", "-R", "-p"] : ["-a", "--reflink=auto"];

export async function cloneProject(original: string, copy: string, signal: AbortSignal) {
  const child = Bun.spawn(["cp", ...CLONING, original, copy], { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  const kill = () => child.kill("SIGKILL");
  signal.addEventListener("abort", kill, { once: true });
  try {
    const complaint = await new Response(child.stderr).text();
    if ((await child.exited) !== 0) throw new Error(complaint.trim().split("\n")[0] || "cp did not finish");
    signal.throwIfAborted();
    await rm(join(copy, ".git", "index.lock"), { force: true });
    await refuseSharedRepository(copy);
  } finally {
    signal.removeEventListener("abort", kill);
  }
}

async function refuseSharedRepository(copy: string) {
  if (!existsSync(join(copy, ".git"))) return;
  const top = await userGit(copy, ["rev-parse", "--show-toplevel"]);
  if (top.code === 0 && realpathSync(top.output) !== realpathSync(copy)) {
    throw new Error("its git settings point outside the copy");
  }
}
