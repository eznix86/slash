import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { FRESH_FOLDER, plainIn, startsAtLostFolder, targetOf } from "~/agent/risk/place.ts";
import type { Command } from "~/agent/risk/flow.ts";
import type { Word } from "~/agent/risk/shell.ts";
import { has, literal } from "~/agent/risk/words.ts";

export type Change =
  { kind: "name"; name: string; value: Word } | { kind: "all" } | { kind: "folder"; folder: string | undefined };

export type Scope = {
  cwd: string | undefined;
  alsoIn: readonly (string | undefined)[];
  previous: string | undefined;
  stack: readonly (string | undefined)[];
  variables: Map<string, Word>;
  exports: Set<string>;
  isExportingAll: boolean;
  locals: Set<string>;
  functions: Map<string, Command>;
  history: Change[];
  isGone: boolean;
  hasUnseen: boolean;
  isInTrap: boolean;
  loops: number;
  prefix: Word[];
  around: string[];
  after: Word[][];
  isNested: boolean;
  isSudo: boolean;
};

export const ASSIGNMENT = /^([A-Za-z_]\w*)\+?=/;
const LINE_READERS = new Set(["mapfile", "readarray", "getopts"]);
const DECLARERS = new Set(["read", "export", "local", "declare", "typeset", "readonly", "unset", ...LINE_READERS]);
export const RUNS_UNSEEN = new Set(["source", ".", "eval"]);
const EXPORTERS = new Set(["export", "readonly"]);
const SPECIAL_BUILTINS = new Set([":", "break", "continue", "exit", "return", "set", "shift", "times", "trap"]);
const OWN_FOLDER = /^(?:(~)|\$(?:HOME(?!\w)|\{HOME\})|(\$(?:PWD(?!\w)|\{PWD\})))(?=\/|$)/;
const NAMES_TMPDIR = /(?<![\w$]|\$\{)TMPDIR\b|\$\{TMPDIR:?=/;
const HOME_THERE = /^(~|\$\{?HOME\b)/;

export function expanded(word: Word, variables: ReadonlyMap<string, Word>) {
  const name = /^\$\{?([A-Za-z_]\w*)\}?$/.exec(word.text)?.[1];
  return (name && variables.get(name)) || word;
}

export const unsure = (name: string): Word => ({ ...literal(`$${name}`), isDynamic: true });

export const distrustTmpdir = (variables: Map<string, Word>) => variables.set("TMPDIR", unsure("TMPDIR"));

export const mayChangeTmpdir = (script: string) => NAMES_TMPDIR.test(script.replace(/\\\n|[\\'"]/g, ""));

export function mayChangeUnseen(program: string, args: Word[]) {
  if (program === "printf") return args[0]?.text === "-v" && Boolean(args[1]?.isDynamic);
  const namesAtRunTime = (word: Word) => word.isDynamic && !ASSIGNMENT.test(word.text);
  return DECLARERS.has(program) && args.some(namesAtRunTime);
}

export const keepsAssignments = (program: string) =>
  DECLARERS.has(program) || RUNS_UNSEEN.has(program) || SPECIAL_BUILTINS.has(program);

type Here = { variables: ReadonlyMap<string, Word>; cwd: string | undefined; isThere: boolean };

export function assignedValue(word: Word, { variables, cwd, isThere }: Here): Word {
  const value = { ...word, text: word.text.slice(word.text.indexOf("=") + 1) };
  if (isThere || value.inner.length > 0) return value;
  const text = value.text.replace(OWN_FOLDER, (written, tilde, pwd) => {
    if (tilde ? !word.isTilde : !value.isDynamic) return written;
    const name = pwd ? "PWD" : "HOME";
    const own = variables.has(name) ? plainIn(variables, name) : pwd ? cwd : homedir();
    return own ?? written;
  });
  return text === value.text || text.includes("$") ? value : { ...value, text, isDynamic: false };
}

export function exported(program: string, args: Word[], here: Here): [string, Word][] {
  if (!EXPORTERS.has(program) || args.some((word) => word.text.startsWith("-"))) return [];
  return args.flatMap((word) => {
    const name = /^([A-Za-z_]\w*)=/.exec(word.text)?.[1];
    return name === undefined ? [] : [[name, assignedValue(word, here)]];
  });
}

export function reassigned(program: string, args: Word[]) {
  if (!DECLARERS.has(program)) return [];
  const isNaming = program === "read" || program === "unset" || LINE_READERS.has(program);
  const named = isNaming ? /^([A-Za-z_]\w*)(?:\[.*)?$/ : ASSIGNMENT;
  return args.flatMap((word) => named.exec(word.text)?.[1] ?? []);
}

export const fork = (scope: Scope): Scope => ({
  ...scope,
  variables: new Map(scope.variables),
  exports: new Set(scope.exports),
  locals: new Set(scope.locals),
  functions: new Map(scope.functions),
});

export function assign(scope: Scope, name: string, value: Word) {
  scope.variables.set(name, value);
  if (scope.isExportingAll) scope.exports.add(name);
  scope.history.push({ kind: "name", name, value });
}

export const forget = (scope: Scope, name: string) => assign(scope, name, unsure(name));

export function forgetAll(scope: Scope) {
  for (const name of scope.variables.keys()) scope.variables.set(name, unsure(name));
  scope.hasUnseen = true;
  scope.history.push({ kind: "all" });
}

export function markExports(scope: Scope, program: string, args: Word[]) {
  const flags = args.filter((word) => /^[-+]/.test(word.text)).map((word) => word.text);
  if (program === "set") {
    const isAll = (sign: string) =>
      flags.some((flag) => flag[0] === sign && flag.includes("a")) ||
      args.some((word, at) => word.text === "allexport" && args[at - 1]?.text === `${sign}o`);
    if (isAll("-")) scope.isExportingAll = true;
    if (isAll("+")) scope.isExportingAll = false;
  }
  const isDeclaring = program === "declare" || program === "typeset";
  if (program !== "export" && !(isDeclaring && flags.some((flag) => /^-\w*x/.test(flag)))) return;
  const isRemoving = flags.includes("-n");
  for (const word of args) {
    const name = /^([A-Za-z_]\w*)(\+?=|$)/.exec(word.text)?.[1];
    if (name !== undefined) scope.exports[isRemoving ? "delete" : "add"](name);
  }
}

export function forgetUnexported(scope: Scope, { isAway }: { isAway: boolean }) {
  for (const name of scope.variables.keys()) {
    const isPassed = !isAway && (scope.exports.has(name) || process.env[name] !== undefined);
    if (!isPassed) scope.variables.set(name, unsure(name));
  }
}

const MOST_FOLDERS = 4;

export const foldersOf = ({ cwd, alsoIn }: Pick<Scope, "cwd" | "alsoIn">) => [cwd, ...alsoIn];

export function setFolders(scope: Scope, folders: (string | undefined)[]) {
  const [first, ...others] = new Set(folders);
  const isCountable = others.length < MOST_FOLDERS;
  scope.cwd = isCountable ? first : undefined;
  scope.alsoIn = isCountable ? others : [];
}

const isSameValue = (one: Word | undefined, other: Word | undefined): boolean =>
  one === other ||
  (one !== undefined &&
    other !== undefined &&
    one.text === other.text &&
    one.isDynamic === other.isDynamic &&
    one.isPattern === other.isPattern &&
    isSameValue(one.orEmpty, other.orEmpty));

export function agreed(name: string, values: (Word | undefined)[], { hasUnseen }: { hasUnseen: boolean }) {
  const [first] = values;
  if (values.every((value) => isSameValue(value, first))) return first!;
  const isEmptyElsewhere = !hasUnseen && process.env[name] === undefined;
  const set = values.flatMap((value) => (value ? [value.orEmpty ?? value] : []));
  const mayBeEmpty = values.some((value) => !value || value.orEmpty);
  const isOneValue = set.every((value) => isSameValue(value, set[0]));
  return isEmptyElsewhere && mayBeEmpty && isOneValue ? { ...unsure(name), orEmpty: set[0]! } : unsure(name);
}

export function join(into: Scope, ways: Scope[]) {
  const reached = ways.filter((way) => !way.isGone);
  const states = reached.length > 0 ? reached : ways;
  const first = states[0]!;
  const hasUnseen = states.some((state) => state.hasUnseen);
  const names = new Set(states.flatMap((state) => [...state.variables.keys()]));
  const variables = new Map(
    [...names].map((name) => {
      const values = states.map((state) => state.variables.get(name));
      return [name, agreed(name, values, { hasUnseen })];
    }),
  );
  const exports = new Set([...first.exports].filter((name) => states.every((state) => state.exports.has(name))));
  const functions = new Map(states.toReversed().flatMap((state) => [...state.functions]));
  const folders = states.flatMap(foldersOf);
  const { previous, stack } = first;
  const isSameStack = states.every(
    (state) => state.stack.length === stack.length && state.stack.every((folder, at) => folder === stack[at]),
  );
  into.previous = states.every((state) => state.previous === previous) ? previous : undefined;
  into.stack = isSameStack ? stack : [];
  into.isExportingAll = states.every((state) => state.isExportingAll);
  into.isGone = states.every((state) => state.isGone);
  into.hasUnseen = hasUnseen;
  into.variables = variables;
  into.exports = exports;
  into.functions = functions;
  into.after = [...new Set(states.flatMap((state) => state.after))];
  into.locals = new Set(states.flatMap((state) => [...state.locals]));
  setFolders(into, folders);
}

export function isSameState(one: Scope, other: Scope) {
  const names = new Set([...one.variables.keys(), ...other.variables.keys()]);
  const folders = new Set(foldersOf(one));
  return (
    [...names].every((name) => isSameValue(one.variables.get(name), other.variables.get(name))) &&
    foldersOf(other).length === folders.size &&
    foldersOf(other).every((folder) => folders.has(folder))
  );
}

type Move = { folders: ReadonlySet<string> | undefined; isLogical?: boolean };

export function moved(scope: Scope, target: Word | undefined, { folders, isLogical }: Move) {
  const home = plainIn(scope.variables, "HOME");
  const named = target ? expanded(target, scope.variables) : home === undefined ? undefined : literal(home);
  if (!folders && (!target || HOME_THERE.test(named!.text))) return undefined;
  if (!named) return homedir();
  const isGuessed = folders !== undefined && startsAtLostFolder(named, scope.variables);
  const to = targetOf(named, scope.cwd, isGuessed ? new Map() : scope.variables);
  if (to.kind === "scratch") return FRESH_FOLDER;
  if (to.kind === "unknown") return undefined;
  const path = isLogical ? resolve(to.written) : to.path;
  return !folders || existsSync(path) || folders.has(path) ? path : undefined;
}

export function changeFolder(scope: Scope, program: string, args: Word[], folders: ReadonlySet<string> | undefined) {
  const elsewhere = scope.alsoIn.map((cwd) => {
    const way = { ...scope, cwd };
    changeOne(way, program, args, folders);
    return { from: cwd, to: way.cwd };
  });
  const from = scope.cwd;
  changeOne(scope, program, args, folders);
  const stayed = whenEmpty(scope, program, args, from);
  if (elsewhere.length > 0 || stayed.length > 0) {
    const ways = [{ from, to: scope.cwd }, ...elsewhere, ...stayed];
    const isAnyThere = ways.some((way) => way.to !== undefined);
    setFolders(
      scope,
      ways.map((way) => way.to ?? (isAnyThere ? way.from : undefined)),
    );
  }
  for (const folder of foldersOf(scope)) scope.history.push({ kind: "folder", folder });
}

function whenEmpty(scope: Scope, program: string, args: Word[], from: string | undefined) {
  const target = args.find((word) => !word.text.startsWith("-"));
  if (program === "popd" || !target || !expanded(target, scope.variables).orEmpty) return [];
  const home = target.isSplit ? [{ from, to: plainIn(scope.variables, "HOME") ?? homedir() }] : [];
  return [{ from, to: from }, ...home];
}

function changeOne(scope: Scope, program: string, args: Word[], folders: ReadonlySet<string> | undefined) {
  const target = args.find((word) => word.text === "-" || !/^-/.test(word.text));
  const from = scope.cwd;
  if (program === "popd") {
    scope.cwd = scope.stack.at(-1);
    scope.stack = scope.stack.slice(0, -1);
  } else if (program === "pushd" && (!target || /^\+\d/.test(target.text))) {
    scope.cwd = target ? undefined : scope.stack.at(-1);
    scope.stack = [...scope.stack.slice(0, -1), from];
  } else {
    if (program === "pushd") scope.stack = [...scope.stack, from];
    const isLogical = !has(args, "-P");
    scope.cwd = target?.text === "-" ? scope.previous : moved(scope, target, { folders, isLogical });
  }
  scope.previous = from;
}
