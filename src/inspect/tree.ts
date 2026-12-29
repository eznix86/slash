import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { Manager, Named, NpmInstall } from "~/inspect/install.ts";
import { LOCK_NAMES, type Locked, lockEntries, type LockName } from "~/inspect/lock-files.ts";
import { BARRING, barrenEnvironment, closedDoor, managerCommand } from "~/inspect/manager.ts";
import { bareName } from "~/inspect/npm-command.ts";
import { barringProxy } from "~/inspect/proxy.ts";
import { isRegistryRange, registrySpec } from "~/inspect/specs.ts";
import { type Finding, Refusal, type Services } from "~/inspect/types.ts";
import { isRecord } from "~/support/guards.ts";
import { parsedJson } from "~/support/parsed-json.ts";
import { isWithin } from "~/support/within.ts";

export type Tree = {
  brought: Locked[];
  asked: Set<string>;
  had: Set<string>;
  refused: Finding[];
};

const RESOLVED_WITHIN_MS = 120_000;
const DEPENDENCIES = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"] as const;
const FORCING = ["overrides", "resolutions", "catalog", "catalogs", "packageExtensions"] as const;

const OWN_LOCKS: Record<Manager, readonly LockName[]> = {
  npm: ["npm-shrinkwrap.json", "package-lock.json"],
  bun: ["bun.lock", "bun.lockb", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
};

const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);

export const manifestAt = (folder: string) => {
  const found = parsedJson(read(join(folder, "package.json")) ?? "");
  return isRecord(found) ? found : undefined;
};

function workspacePatterns(folder: string): string[] {
  const own = manifestAt(folder)?.workspaces;
  const yaml = read(join(folder, "pnpm-workspace.yaml"));
  const listed: unknown = yaml === undefined ? undefined : Bun.YAML.parse(yaml);
  const named = [Array.isArray(own) ? own : isRecord(own) ? own.packages : [], isRecord(listed) ? listed.packages : []];
  return named.flatMap((list) => (Array.isArray(list) ? list.filter((one) => typeof one === "string") : []));
}

export function members(root: string) {
  return workspacePatterns(root)
    .filter((pattern) => !pattern.startsWith("!"))
    .flatMap((pattern) => [...new Bun.Glob(`${pattern.replace(/^\.\/|\/$/g, "")}/package.json`).scanSync(root)])
    .filter((path) => !path.includes("node_modules"))
    .map(dirname)
    .filter((member) => isWithin(join(root, member), root));
}

function* ancestors(folder: string): Generator<string> {
  yield folder;
  if (dirname(folder) !== folder) yield* ancestors(dirname(folder));
}

export function projectOf(folder: string) {
  const above = [...ancestors(folder)];
  const around = above.find((one) => members(one).includes(relative(one, folder)));
  const own = above.find((one) => [...LOCK_NAMES, "package.json"].some((name) => existsSync(join(one, name))));
  return around ?? own ?? folder;
}

function allowedIn(value: unknown, refused: string[]): unknown {
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([name, inner]) => {
      if (typeof inner !== "string") return [[name, allowedIn(inner, refused)]];
      if (isRegistryRange(inner)) return [[name, inner]];
      refused.push(name);
      return [];
    }),
  );
}

function forcedIn(holder: Record<string, unknown>, refused: string[]) {
  const kept = { ...holder };
  for (const field of FORCING) if (field in kept) kept[field] = allowedIn(kept[field], refused);
  return kept;
}

function registryOnly(manifest: Record<string, unknown>) {
  const { packageManager: _runs, devEngines: _engines, pnpm, workspaces, ...rest } = manifest;
  const direct: string[] = [];
  const forced: string[] = [];
  const kept = forcedIn(rest, forced);
  for (const field of DEPENDENCIES) if (field in kept) kept[field] = allowedIn(kept[field], direct);
  if (isRecord(pnpm)) {
    const { overrides, packageExtensions } = pnpm;
    kept.pnpm = forcedIn({ overrides, packageExtensions }, forced);
  }
  if (workspaces !== undefined) kept.workspaces = isRecord(workspaces) ? forcedIn(workspaces, forced) : workspaces;
  return { manifest: kept, direct, forced };
}

async function copyProject(root: string, into: string) {
  const direct: string[] = [];
  const forced: string[] = [];
  for (const member of ["", ...members(root)]) {
    const found = manifestAt(join(root, member));
    if (!found) continue;
    const copy = registryOnly(found);
    direct.push(...copy.direct);
    forced.push(...copy.forced);
    await mkdir(join(into, member), { recursive: true });
    await writeFile(join(into, member, "package.json"), JSON.stringify(copy.manifest));
  }
  for (const name of LOCK_NAMES) {
    const text = read(join(root, name));
    if (text !== undefined) await writeFile(join(into, name), text);
  }
  const yaml = read(join(root, "pnpm-workspace.yaml"));
  if (yaml === undefined) return { direct, forced };
  const listed: unknown = Bun.YAML.parse(yaml);
  const { packages, catalog, catalogs, overrides, packageExtensions } = isRecord(listed) ? listed : {};
  const kept = forcedIn({ catalog, catalogs, overrides, packageExtensions }, forced);
  await writeFile(join(into, "pnpm-workspace.yaml"), JSON.stringify({ packages, ...kept }));
  return { direct, forced };
}

function verbOf({ manager, action }: NpmInstall) {
  if (action === "update") return ["update"];
  if (action === "install") return ["install"];
  if (manager === "npm") return ["install"];
  return manager === "pnpm" ? ["add", "--ignore-workspace-root-check"] : ["add"];
}

type Resolving = { cwd: string; scratch: string; signal: AbortSignal; registry: string };

async function lockOnly(install: NpmInstall, specs: string[], { cwd, scratch, signal, registry }: Resolving) {
  const { manager, workspaces } = install;
  if (manager === "yarn") throw new Refusal("yarn cannot work out what it would install without installing it");
  const env = await barrenEnvironment(scratch);
  await using door = closedDoor();
  const { program, flags, env: closed } = await managerCommand(manager, { env, cwd: env.HOME, signal, door: door.url });
  const chosen = workspaces.flatMap((one) => ["--workspace", one]);
  const [verb, ...extra] = verbOf(install);
  const command = [
    ...program,
    verb!,
    ...specs,
    ...chosen,
    ...extra,
    ...BARRING[manager],
    ...flags,
    "--registry",
    registry,
  ];
  const child = Bun.spawn(command, {
    cwd,
    env: { ...env, ...closed },
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    signal: AbortSignal.any([signal, AbortSignal.timeout(RESOLVED_WITHIN_MS)]),
    killSignal: "SIGKILL",
  });
  const code = await child.exited;
  signal.throwIfAborted();
  if (code !== 0) throw new Refusal(`${manager} could not work out what would be installed`);
}

function entriesAt(root: string, name: LockName) {
  const text = read(join(root, name));
  if (text === undefined) return undefined;
  try {
    return lockEntries(name, text);
  } catch {
    return undefined;
  }
}

function ownLock(root: string, manager: Manager) {
  const name = OWN_LOCKS[manager].find((one) => existsSync(join(root, one)));
  if (name === undefined) return undefined;
  const entries = entriesAt(root, name);
  if (!entries) throw new Refusal(`${name} cannot be read, so what it would install is not known`);
  return entries;
}

function yamlAt(root: string, name: string) {
  const found: unknown = Bun.YAML.parse(read(join(root, name)) ?? "{}");
  return isRecord(found) ? found : {};
}

function codeFiles(manager: Manager, root: string): string[] {
  if (manager === "pnpm") {
    const own = manifestAt(root)?.pnpm;
    const listed = yamlAt(root, "pnpm-workspace.yaml");
    return [
      ...[".pnpmfile.cjs", ".pnpmfile.mjs"].filter((name) => existsSync(join(root, name))),
      ...(isRecord(own) && own.configDependencies ? ["package.json"] : []),
      ...(listed.configDependencies || listed.pnpmfile ? ["pnpm-workspace.yaml"] : []),
    ];
  }
  if (manager !== "yarn") return [];
  const { plugins, yarnPath } = yamlAt(root, ".yarnrc.yml");
  return [
    ...(plugins || yarnPath ? [".yarnrc.yml"] : []),
    ...(/^\s*"?yarn-path"?\s/m.test(read(join(root, ".yarnrc")) ?? "") ? [".yarnrc"] : []),
  ];
}

function lockedBy(install: NpmInstall, root: string) {
  const entries = ownLock(root, install.manager);
  if (!entries) throw new Refusal("there is no lock file that can be read");
  const listed = new Set(entries.map(({ name }) => name));
  const manifest = install.action === "locked" ? undefined : manifestAt(root);
  const missing = DEPENDENCIES.slice(0, 3)
    .flatMap((field) => (isRecord(manifest?.[field]) ? Object.keys(manifest[field]) : []))
    .filter((name) => !listed.has(name));
  if (missing.length > 0) throw new Refusal(`the lock file does not list ${missing.slice(0, 3).join(", ")}`);
  return entries;
}

const NOT_PUBLIC = "it does not come from the public registry";
const RUNS_CODE = "it runs code that cannot be checked here";

const notPublic = (name: string): Finding => ({ name, finding: NOT_PUBLIC, file: "" });

type Treeing = { scratch: string; services: Services; registries: Named[] };

export async function treeOf(install: NpmInstall, specs: string[], treeing: Treeing): Promise<Tree> {
  const { scratch, services, registries } = treeing;
  const { action, manager } = install;
  const isAlone = install.isGlobal || action === "run";
  const root = projectOf(install.folder);
  const locks = isAlone ? [] : LOCK_NAMES.flatMap((name) => entriesAt(root, name) ?? []);
  const asked = new Set(specs.flatMap((spec) => registrySpec(spec)?.name ?? bareName(spec)));
  const had = new Set(locks.map(({ name }) => name));
  const code = isAlone ? [] : codeFiles(manager, root);
  const refused = code.map((name): Finding => ({ name, finding: RUNS_CODE, file: name }));
  if (!isAlone) ownLock(root, manager);
  const isWhole = action === "locked" || (action === "install" && specs.length === 0);
  const isFromLock = action === "locked" || (manager === "yarn" && isWhole);
  if (isFromLock) return { brought: lockedBy(install, root), asked, had, refused };

  const temporary = await mkdtemp(join(scratch, "tree-"));
  const copied = isAlone ? { direct: [], forced: [] } : await copyProject(root, temporary);
  if (isAlone) await writeFile(join(temporary, "package.json"), "{}");
  const cwd = join(temporary, isAlone ? "" : relative(root, install.folder));
  await mkdir(cwd, { recursive: true });
  refused.push(...[...copied.forced, ...copied.direct].map(notPublic));
  const { signal } = services;
  await using proxy = barringProxy({ registry: services.registry, registries, signal });
  try {
    await lockOnly(install, specs, { cwd, scratch, signal, registry: proxy.url });
  } catch (error) {
    refused.push(...proxy.refused());
    if (!(error instanceof Refusal) || refused.length === 0) throw error;
    return { brought: [], asked, had, refused };
  }
  refused.push(...proxy.refused());
  return { brought: ownLock(temporary, manager) ?? [], asked, had, refused };
}
