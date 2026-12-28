import { chmod, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import type { Manager } from "~/inspect/install.ts";
import { Refusal } from "~/inspect/types.ts";

const PASSED_ON = ["TMPDIR", "HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"];
const ANSWERED_WITHIN_MS = 30_000;
const FORBIDDING = ["allow-git", "allow-remote", "allow-file", "allow-directory"];
const PNPM_THAT_BLOCKS = "10.26.0";

export const BARRING: Record<Exclude<Manager, "yarn">, string[]> = {
  npm: [
    "--package-lock-only",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    ...FORBIDDING.map((one) => `--${one}=none`),
  ],
  bun: ["--lockfile-only", "--ignore-scripts", "--save-text-lockfile"],
  pnpm: ["--lockfile-only", "--ignore-scripts", "--ignore-pnpmfile", "--config.block-exotic-subdeps=true"],
};

export const userPath = () =>
  (process.env.PATH ?? "").split(delimiter).filter((entry) => isAbsolute(entry) && !entry.includes("node_modules"));

export async function barrenEnvironment(scratch: string) {
  const home = await mkdtemp(join(scratch, "home-"));
  const barrier = join(home, "barrier");
  await mkdir(barrier);
  await writeFile(join(barrier, "git"), "#!/bin/sh\nexit 1\n");
  await chmod(join(barrier, "git"), 0o700);
  const passed = Object.fromEntries(
    PASSED_ON.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])),
  );
  const direct = [process.env.NO_PROXY ?? process.env.no_proxy, "127.0.0.1", "localhost"].filter(Boolean).join(",");
  return {
    ...passed,
    NO_PROXY: direct,
    no_proxy: direct,
    PATH: [barrier, ...userPath()].join(delimiter),
    HOME: home,
    XDG_CONFIG_HOME: home,
    XDG_CACHE_HOME: join(home, "cache"),
    npm_config_userconfig: join(home, "npmrc"),
    npm_config_globalconfig: join(home, "globalrc"),
    npm_config_cache: join(home, "cache"),
    npm_config_store_dir: join(home, "store"),
    npm_config_update_notifier: "false",
    pnpm_config_block_exotic_subdeps: "true",
    pnpm_config_update_notifier: "false",
    BUN_INSTALL_CACHE_DIR: join(home, "bun"),
    COREPACK_ENABLE_PROJECT_SPEC: "0",
  };
}

type Env = Record<string, string | undefined>;

async function asked(command: string[], env: Env, cwd: string, signal: AbortSignal) {
  const child = Bun.spawn(command, {
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWERED_WITHIN_MS)]),
    killSignal: "SIGKILL",
  });
  const text = await child.stdout.text();
  const isAnswered = (await child.exited) === 0;
  signal.throwIfAborted();
  return isAnswered ? text.trim() : undefined;
}

type Asking = { env: Env; cwd: string; signal: AbortSignal };

async function behindShim(shim: string, { env, cwd, signal }: Asking) {
  const own = { ...env, HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
  const root = await asked([shim, "root", "-g"], own, cwd, signal);
  const node = Bun.which("node", { PATH: env.PATH });
  const real = node ? await asked([node, "-p", "process.execPath"], own, cwd, signal) : undefined;
  if (!root || !real) return undefined;
  const beside = join(dirname(real), "..", "lib", "node_modules");
  const script = [root, beside].map((one) => join(one, "npm", "bin", "npm-cli.js"));
  for (const path of script) if (await Bun.file(path).exists()) return [real, path];
  return undefined;
}

async function npm(found: string, asking: Asking) {
  const { env, cwd, signal } = asking;
  const listing = ["config", "ls", "-l"];
  let command = [found];
  let listed = await asked([...command, ...listing], env, cwd, signal);
  if (listed === undefined) {
    command = (await behindShim(found, asking)) ?? [];
    listed = command.length > 0 ? await asked([...command, ...listing], env, cwd, signal) : undefined;
  }
  if (listed === undefined) throw new Refusal("npm does not run without your own home folder, so it is not asked");
  if (!FORBIDDING.every((name) => new RegExp(`^${name}\\b`, "m").test(listed))) {
    throw new Refusal("npm cannot forbid git and remote dependencies, so it is not asked");
  }
  return command;
}

export async function managerCommand(manager: Exclude<Manager, "yarn">, asking: Asking) {
  const { env, cwd, signal } = asking;
  const found = Bun.which(manager, { PATH: env.PATH });
  if (!found) throw new Refusal(`${manager} is not installed, so what it would install cannot be worked out`);
  if (manager === "npm") return npm(found, asking);
  const version = await asked([found, "--version"], env, cwd, signal);
  if (version === undefined) {
    throw new Refusal(`${manager} does not run without your own home folder, so it is not asked`);
  }
  if (manager === "pnpm" && Bun.semver.order(version, PNPM_THAT_BLOCKS) < 0) {
    throw new Refusal("pnpm cannot forbid git and remote dependencies, so it is not asked");
  }
  return [found];
}
