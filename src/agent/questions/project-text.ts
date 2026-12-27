import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type Invocation, readInvocations } from "~/agent/risk/invocations.ts";
import { toolPath } from "~/agent/risk/place.ts";
import { isRecord } from "~/support/guards.ts";
import { parsedJson } from "~/support/parsed-json.ts";

export type Shown = { name: string; text: string };

export type ProjectText =
  | { kind: "read"; shown?: Shown; bound: string; inner: string[]; cwd: string; script?: string }
  | { kind: "loose"; shown?: Shown; inner: string[]; cwd: string }
  | { kind: "unreadable" };

const UNREADABLE: ProjectText = { kind: "unreadable" };
const DEEPEST = 3;

const PACKAGE_RUNNERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const ELSEWHERE_FLAGS =
  /^(-C|-w|-r|-F|--prefix|--cwd|--dir|--workspace|--workspaces|--filter|--recursive|--workspace-root)(=|$)/;
const BUN_OWN = new Set([
  "add",
  "audit",
  "build",
  "create",
  "exec",
  "i",
  "info",
  "init",
  "install",
  "link",
  "outdated",
  "patch",
  "pm",
  "publish",
  "remove",
  "repl",
  "test",
  "update",
  "upgrade",
  "why",
  "x",
]);
const INSTALLS = new Set([undefined, "install", "i", "ci", "add"]);
const LIFECYCLE = ["preinstall", "install", "postinstall", "prepare"];

const MAKE_ELSEWHERE = /^(-[A-Za-z]*[fCI].*|--(file|makefile|directory|include-dir)(=.*)?)$/;
const MAKEFILES = ["GNUmakefile", "makefile", "Makefile"];
const RULE = /^([^\t#=:.\s][^=:]*|\.PHONY):(?![:=])([^=]*)$/;
const INCLUDES = /^\s*[-s]?include\s/m;

const INTERPRETERS = /^(sh|bash|zsh|dash|ksh|fish|python[\d.]*|node|bun|deno|ruby|perl|php|tsx|ts-node|source|\.)$/;
const SHELLS = /^(sh|bash|zsh|dash|ksh|source|\.)$/;
const INLINE_FLAGS: [RegExp, RegExp][] = [
  [SHELLS, /^-[a-zA-Z]*c[a-zA-Z]*$/],
  [/^python/, /^-[a-zA-Z]*[cm]$/],
  [/^(node|bun|deno|tsx|ts-node)$/, /^(-[ep]|--eval|--print)$/],
  [/^(perl|ruby)$/, /^-[a-zA-Z]*[eE]$/],
  [/^php$/, /^-r$/],
];

const read = (path: string) => {
  try {
    return statSync(path).isFile() ? readFileSync(path, "utf8") : undefined;
  } catch {
    return undefined;
  }
};

const above = (folder: string, name: string): string | undefined => {
  const text = read(join(folder, name));
  if (text !== undefined) return text;
  const parent = dirname(folder);
  return parent === folder ? undefined : above(parent, name);
};

function scriptsOf(cwd: string) {
  const parsed = parsedJson(above(cwd, "package.json") ?? "{}");
  return isRecord(parsed) && isRecord(parsed.scripts) ? parsed.scripts : {};
}

type Script = { isShell: boolean; cwd: string };

function fileScript(path: string, { isShell, cwd }: Script): ProjectText {
  const text = read(path);
  if (text === undefined) return UNREADABLE;
  const inner = isShell || /^#!.*\b(ba|z|da|k)?sh\b/.test(text) ? [text] : [];
  return { kind: "read", bound: text, inner, cwd };
}

function packageText({ program, args }: Invocation, cwd: string): ProjectText | undefined {
  const texts = args.map((word) => word.text);
  if (texts.some((text) => ELSEWHERE_FLAGS.test(text))) return UNREADABLE;
  const words = texts.filter((text) => !text.startsWith("-"));
  const name = words[0] === "run" ? words[1] : words[0];
  const isOwn = program === "bun" && words[0] !== "run" && BUN_OWN.has(name ?? "");
  if (program === "bun" && !isOwn && name !== undefined && read(resolve(cwd, name)) !== undefined) {
    return fileScript(resolve(cwd, name), { isShell: false, cwd });
  }
  const scripts = scriptsOf(cwd);
  if (Object.keys(scripts).length === 0) return undefined;
  const isNamed = !isOwn && name !== undefined && typeof scripts[name] === "string";
  const wanted = isNamed ? [`pre${name}`, name, `post${name}`] : INSTALLS.has(name) ? LIFECYCLE : [];
  const found = wanted.flatMap((one) => (typeof scripts[one] === "string" ? [[one, scripts[one]] as const] : []));
  const hooksMayRun = program === "pnpm" || program === "yarn";
  const lines = found.map(([one, script]) => {
    const isHook = one !== name && isNamed;
    return isHook ? `${one}${hooksMayRun ? " (may run)" : ""}: ${script}` : script;
  });
  const shown = lines.length > 0 ? { name: `${program} ${name ?? "install"}`, text: lines.join("; ") } : undefined;
  const inner = found.map(([, script]) => script);
  const script = isNamed ? { script: JSON.stringify([cwd, name]) } : {};
  return { kind: "read", ...(shown ? { shown } : {}), bound: JSON.stringify(scripts), inner, cwd, ...script };
}

type Target = { needs: string[]; recipe: string[] };

function targetsIn(makefile: string) {
  const targets = new Map<string, Target>();
  let open: Target[] = [];
  for (const line of makefile.replaceAll("\\\n", " ").split("\n")) {
    if (line.startsWith("\t")) {
      for (const target of open) target.recipe.push(line.trim().replace(/^[@+-]+/, ""));
      continue;
    }
    if (line.trim() === "" || line.startsWith("#")) continue;
    const [, names, rest] = RULE.exec(line) ?? [];
    const [needs = "", ...inline] = (rest ?? "").split(";");
    open = (names?.trim().split(/\s+/) ?? []).map((name) => {
      const target = targets.get(name) ?? { needs: [], recipe: [] };
      target.needs.push(...needs.split(/\s+/).filter((need) => need !== "" && need !== "|"));
      if (inline.length > 0) target.recipe.push(inline.join(";").trim());
      targets.set(name, target);
      return target;
    });
  }
  return targets;
}

function gathered(targets: Map<string, Target>, wanted: string[]) {
  const seen = new Set<string>();
  const waiting = [...wanted];
  const found: [string, Target][] = [];
  while (waiting.length > 0) {
    const name = waiting.shift()!;
    const target = targets.get(name);
    if (!target || seen.has(name)) continue;
    seen.add(name);
    found.push([name, target]);
    waiting.push(...target.needs);
  }
  return found;
}

function makeText({ args }: Invocation, cwd: string): ProjectText {
  const texts = args.map((word) => word.text);
  if (texts.some((text) => MAKE_ELSEWHERE.test(text))) return UNREADABLE;
  const makefile = MAKEFILES.map((name) => read(join(cwd, name))).find((text) => text !== undefined);
  if (makefile === undefined) return UNREADABLE;
  const targets = targetsIn(makefile);
  const named = texts.filter((text) => !text.startsWith("-") && !text.includes("="));
  const first = [...targets.keys()].find((name) => !name.startsWith("."));
  const wanted = named.length > 0 ? named : first === undefined ? [] : [first];
  const found = gathered(targets, wanted);
  const inner = found.flatMap(([, target]) => target.recipe);
  const notes = [
    ...(wanted.some((name) => !targets.has(name)) ? ["a target is not written in the Makefile"] : []),
    ...(INCLUDES.test(makefile) ? ["the Makefile includes other files"] : []),
    ...(inner.some((line) => line.includes("$(") || line.includes("${")) ? ["make fills in variables"] : []),
  ];
  const lines = found.map(([name, { recipe }], at) => (at === 0 ? recipe.join("; ") : `${name}: ${recipe.join("; ")}`));
  const note = notes.length > 0 ? ` (not certain: ${notes.join(", ")})` : "";
  const shown = found.length > 0 ? { name: `make ${wanted.join(" ")}`, text: `${lines.join("; ")}${note}` } : undefined;
  const base = { ...(shown ? { shown } : {}), inner, cwd };
  return INCLUDES.test(makefile) ? { kind: "loose", ...base } : { kind: "read", ...base, bound: makefile };
}

function interpreted({ program, args, reads }: Invocation, cwd: string): ProjectText | undefined {
  const at = args.findIndex((word) => !word.text.startsWith("-") && word.text !== "run");
  const inline = INLINE_FLAGS.find(([programs]) => programs.test(program))?.[1];
  if (args.slice(0, at < 0 ? undefined : at).some((word) => inline?.test(word.text))) return undefined;
  const named = (at < 0 ? reads[0] : args[at])?.text;
  if (named === undefined) return undefined;
  const path = toolPath(named, cwd);
  const isShell = SHELLS.test(program);
  if (read(path) !== undefined) return fileScript(path, { isShell, cwd });
  return named.includes("/") || /\.\w+$/.test(named) || isShell ? UNREADABLE : undefined;
}

const runsText = ({ program, named }: Invocation) =>
  /^g?make$/.test(program) || PACKAGE_RUNNERS.has(program) || INTERPRETERS.test(program) || named.includes("/");

function textsOf(invocation: Invocation): ProjectText[] {
  const { program, named, cwd, isRemote } = invocation;
  if (isRemote) return [];
  if (cwd === undefined) return runsText(invocation) ? [UNREADABLE] : [];
  if (program === "make" || program === "gmake") return [makeText(invocation, cwd)];
  if (named.includes("/") && !INTERPRETERS.test(program)) {
    return [fileScript(toolPath(named, cwd), { isShell: false, cwd })];
  }
  const packaged = PACKAGE_RUNNERS.has(program) ? packageText(invocation, cwd) : undefined;
  if (packaged) return [packaged];
  const run = INTERPRETERS.test(program) ? interpreted(invocation, cwd) : undefined;
  return run ? [run] : [];
}

export function projectTexts(
  invocations: Invocation[],
  seen: ReadonlySet<string> = new Set(),
  depth = 0,
): ProjectText[] {
  return invocations.flatMap(textsOf).flatMap((found) => {
    if (found.kind === "unreadable" || found.inner.length === 0) return [found];
    const script = found.kind === "read" ? found.script : undefined;
    if (script !== undefined && seen.has(script)) return [found];
    if (depth >= DEEPEST) return [found, UNREADABLE];
    const known = script === undefined ? seen : new Set([...seen, script]);
    const nested = found.inner.flatMap((text) =>
      projectTexts(readInvocations(text, found.cwd).invocations, known, depth + 1),
    );
    return [found, ...nested];
  });
}

export function boundText(invocations: Invocation[]) {
  const found = projectTexts(invocations);
  const bound = found.flatMap((one) => (one.kind === "read" ? [one.bound] : []));
  if (bound.length < found.length) return undefined;
  return bound.length === 0 ? "" : String(Bun.hash(JSON.stringify(bound)));
}
