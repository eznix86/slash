import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { FRESH_FOLDER, plainIn, startsAtLostFolder, targetOf } from "~/agent/risk/place.ts";
import type { Word } from "~/agent/risk/shell.ts";
import { has, literal } from "~/agent/risk/words.ts";

export type Scope = {
  cwd: string | undefined;
  previous: string | undefined;
  stack: readonly (string | undefined)[];
  variables: Map<string, Word>;
  prefix: Word[];
  around: string[];
  after: Word[][];
  isNested: boolean;
  isSudo: boolean;
};

export const ASSIGNMENT = /^([A-Za-z_]\w*)\+?=/;
const DECLARERS = new Set(["read", "export", "local", "declare", "typeset", "readonly", "unset"]);
const NAMES_BY_ARGUMENT = new Set([...DECLARERS, "mapfile", "readarray", "getopts"]);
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
  return NAMES_BY_ARGUMENT.has(program) && args.some(namesAtRunTime);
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
  const named = program === "read" || program === "unset" ? /^([A-Za-z_]\w*)$/ : ASSIGNMENT;
  return args.flatMap((word) => named.exec(word.text)?.[1] ?? []);
}

export const fork = (scope: Scope): Scope => ({ ...scope, variables: new Map(scope.variables) });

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
