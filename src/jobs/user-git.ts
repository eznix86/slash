export async function userGit(folder: string, args: string[]) {
  const { GIT_DIR, GIT_WORK_TREE, GIT_COMMON_DIR, GIT_INDEX_FILE, ...env } = process.env;
  const program = Bun.which("git", { PATH: env.PATH ?? "" }) ?? "git";
  const child = Bun.spawn([program, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], {
    cwd: folder,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [output, complaint] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  const code = await child.exited;
  return { code, output: output.replace(/\n$/, ""), complaint: complaint.trim().split("\n")[0] ?? "" };
}
