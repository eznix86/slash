import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const SETTINGS = [
  "core.attributesFile=/dev/null",
  "core.hooksPath=/dev/null",
  "core.autocrlf=false",
  "core.fsmonitor=false",
  "core.symlinks=true",
  "core.filemode=true",
  "gc.auto=0",
];
const AS_STORED = "* -text -filter -ident -working-tree-encoding -eol\n";

export type GitOptions = {
  input?: string | Uint8Array;
  workTree?: string;
  index?: string;
  packed?: boolean;
  milliseconds?: number;
  excludes?: string;
};

export const isGitInstalled = () => gitProgram() !== null;

const gitProgram = () => Bun.which("git", { PATH: process.env.PATH ?? "" });

async function usersGit(workTree: string, args: string[]) {
  const { GIT_DIR, GIT_WORK_TREE, GIT_COMMON_DIR, ...env } = process.env;
  const child = Bun.spawn([gitProgram() ?? "git", ...args], {
    cwd: workTree,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const answer = (await new Response(child.stdout).text()).replace(/\n$/, "");
  return (await child.exited) === 0 && answer ? answer : undefined;
}

export async function userExcludes(workTree: string) {
  const chosen = await usersGit(workTree, ["config", "--path", "--get", "core.excludesFile"]);
  if (chosen !== undefined) return chosen;
  return join(process.env.XDG_CONFIG_HOME || join(process.env.HOME || homedir(), ".config"), "git", "ignore");
}

export async function repositoryExcludes(workTree: string) {
  if (!existsSync(join(workTree, ".git"))) return "";
  const path = await usersGit(workTree, ["rev-parse", "--git-path", "info/exclude"]);
  if (path === undefined) return "";
  return readFile(resolve(workTree, path), "utf8").catch(() => "");
}

export function openRepository(store: string, chosen: readonly string[] = []) {
  const directory = join(store, "git");

  function environment({ workTree, index }: GitOptions) {
    return {
      PATH: process.env.PATH ?? "",
      HOME: directory,
      LC_ALL: "C",
      GIT_DIR: directory,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_ATTR_NOSYSTEM: "1",
      ...(workTree === undefined ? {} : { GIT_WORK_TREE: workTree }),
      ...(index === undefined ? {} : { GIT_INDEX_FILE: index }),
    };
  }

  function command(args: readonly string[], { packed, excludes = "/dev/null" }: GitOptions) {
    const own = [...SETTINGS, ...chosen, `core.excludesFile=${excludes}`];
    const settings = packed ? [...own, "core.bigFileThreshold=1"] : own;
    return [gitProgram() ?? "git", ...settings.flatMap((setting) => ["-c", setting]), ...args];
  }

  async function run(args: readonly string[], options: GitOptions = {}) {
    const { input, workTree, milliseconds } = options;
    const child = Bun.spawn(command(args, options), {
      cwd: workTree ?? store,
      env: environment(options),
      stdin: input === undefined ? "ignore" : new Blob([input]),
      stdout: "pipe",
      stderr: "pipe",
      ...(milliseconds === undefined ? {} : { timeout: milliseconds, killSignal: "SIGKILL" }),
    });
    const [output, complaint] = await Promise.all([
      new Response(child.stdout).bytes(),
      new Response(child.stderr).text(),
    ]);
    const code = await child.exited;
    return { code, output, complaint };
  }

  async function git(args: readonly string[], options: GitOptions = {}) {
    const { code, output, complaint } = await run(args, options);
    if (code !== 0) throw new Error(`git ${args[0]} failed: ${complaint.trim().split("\n")[0] || `exit ${code}`}`);
    return output;
  }

  const text = async (args: readonly string[], options?: GitOptions) =>
    new TextDecoder().decode(await git(args, options));

  return {
    directory,
    git,
    run,
    text,
    async create() {
      await mkdir(store, { recursive: true, mode: 0o700 });
      await chmod(store, 0o700);
      if (existsSync(join(directory, "info", "attributes"))) return;
      await git(["init", "--quiet", "--template="]);
      await mkdir(join(directory, "info"), { recursive: true });
      await writeFile(join(directory, "info", "attributes"), AS_STORED);
    },
    remove: () => rm(directory, { recursive: true, force: true }),
    async halfPackRemover() {
      const packs = join(directory, "objects", "pack");
      const halves = async () => (await readdir(packs).catch(() => [])).filter((name) => name.startsWith("tmp_"));
      const earlier = new Set(await halves());
      return async () => {
        for (const name of await halves()) if (!earlier.has(name)) await rm(join(packs, name), { force: true });
      };
    },
    save: async (content: Uint8Array) =>
      (await text(["hash-object", "-w", "--no-filters", "--stdin"], { input: content })).trim(),
    async contentsOf(blobs: readonly string[]) {
      const contents = new Map<string, Uint8Array>();
      if (blobs.length === 0) return contents;
      const output = await git(["cat-file", "--batch"], { input: blobs.map((blob) => `${blob}\n`).join("") });
      let at = 0;
      for (const blob of blobs) {
        const end = output.indexOf(10, at);
        const [, , size] = new TextDecoder().decode(output.subarray(at, end)).split(" ");
        if (size === undefined) throw new Error(`The undo store has lost a file: ${blob}`);
        contents.set(blob, output.slice(end + 1, end + 1 + Number(size)));
        at = end + 2 + Number(size);
      }
      return contents;
    },
    async keep(name: string, blobs: Iterable<string>) {
      const entries = [...new Set(blobs)].map((blob, at) => `100644 blob ${blob}\t${at}\n`);
      const tree = (await text(["mktree"], { input: entries.join("") })).trim();
      await git(["update-ref", `refs/keep/${name}`, tree]);
    },
    keepTree: (name: string, tree: string) => git(["update-ref", `refs/keep/${name}`, tree]),
    release: (name: string) => git(["update-ref", "-d", `refs/keep/${name}`]),
    cleanInBackground() {
      const options = {};
      Bun.spawn(command(["gc", "--quiet", "--prune=1.day.ago"], options), {
        env: environment(options),
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        detached: true,
      }).unref();
    },
  };
}

export type Repository = ReturnType<typeof openRepository>;
