const RUNS_FILTERS = new Set(["status", "diff", "ls-files"]);
const FIXED = ["core.hooksPath=/dev/null", "core.fsmonitor=false", "log.showSignature=false"];

async function spawned(command: string[], cwd: string, env: Record<string, string | undefined>) {
  const child = Bun.spawn(command, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [output, complaint] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  const code = await child.exited;
  return { code, output: output.replace(/\n$/, ""), complaint: complaint.trim().split("\n")[0] ?? "" };
}

async function withoutFilters(program: string, folder: string, env: Record<string, string | undefined>) {
  const found = await spawned([program, "config", "-z", "--name-only", "--get-regexp", "^filter\\."], folder, env);
  const names = found.output.split("\0").flatMap((key) => (key ? [key.slice(0, key.lastIndexOf("."))] : []));
  const off = [...new Set(names)].flatMap((name) => [
    [`${name}.clean`, ""],
    [`${name}.smudge`, ""],
    [`${name}.process`, ""],
    [`${name}.required`, "false"],
  ]);
  const first = Number(env.GIT_CONFIG_COUNT ?? 0);
  const added = off.flatMap(([key, value], at) => [
    [`GIT_CONFIG_KEY_${first + at}`, key!],
    [`GIT_CONFIG_VALUE_${first + at}`, value!],
  ]);
  return { ...env, ...Object.fromEntries(added), GIT_CONFIG_COUNT: String(first + off.length) };
}

export async function userGit(folder: string, args: string[]) {
  const { GIT_DIR, GIT_WORK_TREE, GIT_COMMON_DIR, GIT_INDEX_FILE, ...own } = process.env;
  const program = Bun.which("git", { PATH: own.PATH ?? "" }) ?? "git";
  const env = { ...own, GIT_ALLOW_PROTOCOL: "file", GIT_NO_LAZY_FETCH: "1" };
  const verb = args.find((arg) => !arg.startsWith("-")) ?? "";
  const [before, after] = [args.slice(0, args.indexOf(verb) + 1), args.slice(args.indexOf(verb) + 1)];
  const asked = verb === "diff" ? [...before, "--no-ext-diff", "--no-textconv", ...after] : args;
  const fixed = FIXED.flatMap((setting) => ["-c", setting]);
  const safe = RUNS_FILTERS.has(verb) ? await withoutFilters(program, folder, env) : env;
  return spawned([program, ...fixed, ...asked], folder, safe);
}
