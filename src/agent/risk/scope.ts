import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { targetOf } from "~/agent/risk/place.ts";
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
const DECLARERS = new Set(["read", "export", "local", "declare", "typeset", "readonly"]);
const HOME_THERE = /^(~|\$\{?HOME\b)/;

export function expanded(word: Word, variables: ReadonlyMap<string, Word>) {
  const name = /^\$\{?([A-Za-z_]\w*)\}?$/.exec(word.text)?.[1];
  return (name && variables.get(name)) || word;
}

export const unsure = (name: string): Word => ({ ...literal(`$${name}`), isDynamic: true });

export function reassigned(program: string, args: Word[]) {
  if (!DECLARERS.has(program)) return [];
  const named = program === "read" ? /^([A-Za-z_]\w*)$/ : ASSIGNMENT;
  return args.flatMap((word) => named.exec(word.text)?.[1] ?? []);
}

export const fork = (scope: Scope): Scope => ({ ...scope, variables: new Map(scope.variables) });

type Move = { folders: ReadonlySet<string> | undefined; isLogical?: boolean };

export function moved(scope: Scope, target: Word | undefined, { folders, isLogical }: Move) {
  const named = target && expanded(target, scope.variables);
  if (!folders && (!named || HOME_THERE.test(named.text))) return undefined;
  if (!named) return homedir();
  const to = targetOf(named, scope.cwd, scope.variables);
  if (to.kind === "scratch") return join(tmpdir(), "slash-scratch");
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
