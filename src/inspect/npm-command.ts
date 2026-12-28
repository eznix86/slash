import { basename, resolve } from "node:path";
import type { Install, Manager, Named, NpmInstall } from "~/inspect/install.ts";
import { localBinary } from "~/inspect/local-binary.ts";
import { npmCommand } from "~/inspect/npm-verbs.ts";

type Line = { words: string[]; folder: string };

type Flags = { rest: string[]; valued: Map<string, string[]>; switches: Set<string> };

const MANAGERS: Record<string, Manager> = {
  npm: "npm",
  npx: "npm",
  bun: "bun",
  bunx: "bun",
  pnpm: "pnpm",
  pnpx: "pnpm",
  pn: "pnpm",
  pnx: "pnpm",
  yarn: "yarn",
};

const RUNNERS = new Set(["npx", "bunx", "pnpx", "pnx"]);
const SHORTCUT = new Set(["npx", "bunx"]);

const VALUED = new Set([
  "--registry",
  "--prefix",
  "--cwd",
  "--dir",
  "-C",
  "--workspace",
  "-w",
  "--filter",
  "-F",
  "--tag",
  "--omit",
  "--include",
  "--cache",
  "--loglevel",
  "--otp",
  "--package",
  "-p",
  "--call",
  "-c",
]);

const VALUED_BY_RUNNERS_ONLY = new Set(["-p", "-c"]);

const CONFIG_FLAGS = ["--userconfig", "--globalconfig", "--config"];

const ADD = new Set(["add", "a"]);

type Action = NpmInstall["action"] | "exec" | "create" | "link" | "audit";

const NPM_ACTIONS: Record<string, Action> = {
  install: "install",
  "install-test": "install",
  ci: "locked",
  "install-ci-test": "locked",
  update: "update",
  exec: "exec",
  init: "create",
  link: "link",
  audit: "audit",
};

const VERBS: Record<Exclude<Manager, "npm">, Record<string, Action>> = {
  bun: {
    install: "install",
    i: "install",
    add: "add",
    a: "add",
    update: "update",
    ci: "locked",
    x: "exec",
    create: "create",
    c: "create",
    link: "link",
  },
  pnpm: {
    install: "install",
    i: "install",
    it: "install",
    "install-test": "install",
    add: "add",
    update: "update",
    up: "update",
    upgrade: "update",
    ci: "locked",
    dlx: "exec",
    create: "create",
    link: "link",
  },
  yarn: { install: "install", add: "add", upgrade: "update", up: "update", dlx: "exec", create: "create" },
};

function actionOf(manager: Manager, verb: string | undefined) {
  if (verb === undefined) return undefined;
  if (manager === "npm") {
    const command = npmCommand(verb);
    return command === undefined ? undefined : NPM_ACTIONS[command];
  }
  return Object.hasOwn(VERBS[manager], verb) ? VERBS[manager][verb] : undefined;
}

function flagsIn(words: string[], manager: Manager, { isRunner = false } = {}): Flags {
  const found: Flags = { rest: [], valued: new Map(), switches: new Set() };
  const isValued = (flag: string) =>
    (VALUED.has(flag) && !(manager === "pnpm" && flag === "-w") && (isRunner || !VALUED_BY_RUNNERS_ONLY.has(flag))) ||
    CONFIG_FLAGS.includes(flag) ||
    /^--@[\w.-]+:registry$/.test(flag);
  for (let at = 0; at < words.length; at++) {
    const word = words[at]!;
    if (word === "--") {
      found.rest.push(...words.slice(at + 1));
      break;
    }
    if (!word.startsWith("-")) {
      found.rest.push(word);
      continue;
    }
    const [flag, joined] = word.split(/=(.*)/s);
    found.switches.add(flag!);
    if (!isValued(flag!)) continue;
    const value = joined ?? words[++at];
    if (value !== undefined) found.valued.set(flag!, [...(found.valued.get(flag!) ?? []), value]);
  }
  return found;
}

const valuesOf = ({ valued }: Flags, ...flags: string[]) => flags.flatMap((flag) => valued.get(flag) ?? []);

function namedIn({ valued }: Flags): Named[] {
  return [...valued].flatMap(([flag, values]) => {
    const scope = flag === "--registry" ? "" : /^--(@[\w.-]+):registry$/.exec(flag)?.[1];
    return scope === undefined ? [] : values.map((url) => ({ scope, url }));
  });
}

function otherConfig(manager: Manager, flags: Flags) {
  const given = valuesOf(flags, ...CONFIG_FLAGS, ...(manager === "bun" ? ["-c"] : []));
  return given.length > 0;
}

const refusedConfig = (manager: Manager): Install => ({
  kind: "refused",
  name: manager,
  finding: "the command names another config file",
});

function runnerWords(words: string[]) {
  const before: string[] = [];
  let at = 0;
  for (; words[at]?.startsWith("-"); at++) {
    before.push(words[at]!);
    const isJoined = words[at]!.includes("=");
    const flag = words[at]!.split("=")[0]!;
    if (!isJoined && (VALUED.has(flag) || /^--@[\w.-]+:registry$/.test(flag))) before.push(words[++at] ?? "");
  }
  return { flags: before, command: words[at], after: words.slice(at + 1) };
}

export function bareName(spec: string) {
  const at = spec.indexOf("@", 1);
  return at < 0 ? spec : spec.slice(0, at);
}

type Running = {
  manager: Manager;
  given: string[];
  command: string | undefined;
  flags: Flags;
  folder: string;
  isShortcut?: boolean;
};

const runs = (manager: Manager, specs: string[], { flags, folder }: Running) =>
  ({
    kind: "npm",
    manager,
    action: "run",
    specs,
    folder,
    workspaces: [],
    isGlobal: false,
    registries: namedIn(flags),
  }) satisfies Install;

function ownProgram(spec: string, running: Running): Install | undefined {
  if (spec !== bareName(spec) || spec.includes("/")) return undefined;
  const binary = localBinary(spec, running.folder);
  switch (binary.kind) {
    case "none":
      return undefined;
    case "unowned":
      return { kind: "refused", name: spec, finding: "it runs a local program that belongs to no package" };
    case "owned": {
      const { local } = binary;
      return { ...runs(running.manager, [`${local.name}@${local.version}`], running), local };
    }
    default:
      return binary satisfies never;
  }
}

function ran(running: Running): Install[] {
  const { manager, given, command, flags, isShortcut } = running;
  if (otherConfig(manager, flags)) return [refusedConfig(manager)];
  const specs = given.length > 0 ? given : command === undefined ? [] : [command];
  if (specs.length === 0) return [];
  const own = isShortcut && given.length === 0 ? ownProgram(specs[0]!, running) : undefined;
  return [own ?? runs(manager, specs, running)];
}

function run(manager: Manager, words: string[], folder: string, { isShortcut = false } = {}): Install[] {
  const { flags: before, command, after } = runnerWords(words);
  const flags = flagsIn(before, manager, { isRunner: true });
  const given = valuesOf(flags, "--package", "-p");
  const own = ran({ manager, given, command, flags, folder, isShortcut });
  const inner = command === undefined ? "" : bareName(command);
  if (!Object.hasOwn(MANAGERS, inner) || RUNNERS.has(inner)) return own;
  return [...own, ...managed(MANAGERS[inner]!, after, folder)];
}

function npmExec(words: string[], folder: string): Install[] {
  const end = words.indexOf("--");
  const flags = flagsIn(end < 0 ? words : words.slice(0, end), "npm");
  const given = valuesOf(flags, "--package");
  const command = flags.rest[0] ?? (end < 0 ? undefined : words[end + 1]);
  return ran({ manager: "npm", given, command, flags, folder });
}

export function creator(spec: string) {
  const at = spec.indexOf("@", 1);
  const name = bareName(spec);
  const version = at < 0 ? "" : spec.slice(at);
  if (name.startsWith("@")) {
    const [scope, rest] = name.split("/");
    return `${scope}/${rest === undefined ? "create" : `create-${rest}`}${version}`;
  }
  return `${name.includes("/") || name.includes(":") ? "" : "create-"}${name}${version}`;
}

export function verbAt(manager: Manager, words: string[]) {
  let at = 0;
  while (words[at]?.startsWith("-"))
    at += VALUED.has(words[at]!) && !(manager === "pnpm" && words[at] === "-w") ? 2 : 1;
  return at;
}

type Verb = { verb: string; action: Action; before: string[]; after: string[]; isGlobal: boolean };

function verbIn(manager: Manager, words: string[]): Verb | undefined {
  const at = verbAt(manager, words);
  const isGlobal = words[at] === "global" && manager === "yarn";
  const isWorkspace = words[at] === "workspace" && manager === "yarn";
  const skipped = isGlobal ? 1 : isWorkspace ? 2 : 0;
  const verb = words[at + skipped] ?? (manager === "yarn" ? "install" : undefined);
  const action = actionOf(manager, verb);
  if (!action) return undefined;
  return { verb: verb!, action, before: words.slice(0, at), after: words.slice(at + skipped + 1), isGlobal };
}

function managed(manager: Manager, words: string[], folder: string): Install[] {
  const found = verbIn(manager, words);
  if (!found) return [];
  const { verb, action, before, after } = found;
  const leading = flagsIn(before, manager, { isRunner: action === "exec" });
  const flags = flagsIn(after, manager);
  const all = { ...leading, valued: new Map([...leading.valued, ...flags.valued]) };
  const moved = valuesOf(all, "--prefix", "--cwd", "--dir", "-C").at(-1);
  const there = moved === undefined ? folder : resolve(folder, moved);
  const switches = new Set([...leading.switches, ...flags.switches]);
  if (switches.has("--help") || switches.has("-h")) return [];
  if (action === "exec") {
    return manager === "npm" ? npmExec([...before, ...after], there) : run(manager, [...before, ...after], there);
  }
  if (otherConfig(manager, all)) return [refusedConfig(manager)];
  const registries = namedIn(all);
  const install = { kind: "npm", manager, folder: there, workspaces: [] as string[], registries } as const;
  if (action === "create") {
    const [template] = flags.rest;
    if (template === undefined) return [];
    return [{ ...install, action: "run", specs: [creator(template)], isGlobal: false }];
  }
  const specs = action === "audit" ? [] : flags.rest;
  if (action === "audit") {
    return flags.rest[0] === "fix" ? [{ ...install, action: "update", specs, isGlobal: false }] : [];
  }
  const isGlobal = found.isGlobal || switches.has("-g") || switches.has("--global") || action === "link";
  const workspaces = manager === "npm" ? valuesOf(all, "--workspace", "-w") : [];
  const isFrozen = switches.has("--frozen-lockfile") || switches.has("--immutable");
  const kind =
    action === "locked" || (action === "install" && specs.length === 0 && isFrozen)
      ? "locked"
      : (action === "install" && specs.length > 0) || action === "link" || ADD.has(verb)
        ? "add"
        : action;
  if (kind === "add" && specs.length === 0) return [];
  return [{ ...install, action: kind, specs, workspaces, isGlobal }];
}

export function npmInstalls({ words, folder }: Line): Install[] {
  const [head, ...args] = words;
  const name = basename(head ?? "");
  const manager = Object.hasOwn(MANAGERS, name) ? MANAGERS[name] : undefined;
  if (!manager) return [];
  if (!RUNNERS.has(name)) return managed(manager, args, folder);
  return run(manager, args, folder, { isShortcut: SHORTCUT.has(name) });
}

export const managerNamed = (name: string) => (Object.hasOwn(MANAGERS, name) ? MANAGERS[name] : undefined);

export const isManager = (word: string) => Object.hasOwn(MANAGERS, basename(word));
