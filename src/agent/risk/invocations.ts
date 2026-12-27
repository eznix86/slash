import { basename } from "node:path";
import { type Command, parse, type Reader, walk, walkCommand } from "~/agent/risk/flow.ts";
import { executed, inContainer, onEachRoot, scriptIn, setBySourcing, trapped } from "~/agent/risk/inner-scripts.ts";
import { placesOf, targetOf } from "~/agent/risk/place.ts";
import {
  agreed,
  assign,
  changeFolder,
  distrustTmpdir,
  expanded,
  exported,
  foldersOf,
  forget,
  forgetAll,
  forgetUnexported,
  fork,
  join,
  keepsAfterwards,
  keepsAssignments,
  lost,
  markExports,
  mayStillBe,
  mayChangeTmpdir,
  mayChangeUnseen,
  reassigned,
  RUNS_UNSEEN,
  type Change,
  type Scope,
  setFolders,
  unsure,
} from "~/agent/risk/scope.ts";
import { readScript, type Simple, type Word } from "~/agent/risk/shell.ts";
import { logsIn } from "~/agent/risk/ssh.ts";
import { type Peeled, peel } from "~/agent/risk/unwrap.ts";
import { findRoots, literal, operands, programOf, splitWord, texts } from "~/agent/risk/words.ts";
import { copyOf, downloadedBy, writtenTo } from "~/agent/risk/written.ts";

export type Invocation = {
  program: string;
  named: string;
  reads: Word[];
  args: Word[];
  line: Word[];
  after: Word[][];
  outputs: Word[];
  overwritten: Word[];
  inputs: string[];
  isVerbatimInput: boolean;
  isFed: boolean;
  cwd: string | undefined;
  alsoIn: readonly (string | undefined)[];
  variables: ReadonlyMap<string, Word>;
  upstream: string[][];
  inside: string[];
  around: string[];
  fetched: ReadonlySet<string>;
  moved: ReadonlySet<string>;
  isRemote: boolean;
  isNested: boolean;
  isAfterLink: boolean;
  isSudo: boolean;
  isInTrap: boolean;
  onMachine: boolean;
};

export type Read = { invocations: Invocation[]; unreadable: string | undefined };

export const fromEveryFolder = (invocation: Invocation) => foldersOf(invocation).map((cwd) => ({ ...invocation, cwd }));

type Definition = { body: Command; scope: Scope; depth: number };

const substitutionsOf = (commands: Simple[]) =>
  commands.reduce<Simple[][]>((found, command) => {
    if (command.isOpening || found.length === 0) found.push([command]);
    else found.at(-1)!.push(command);
    return found;
  }, []);

type Evaluating = { args: Word[]; child: Scope; scope: Scope; depth: number };

type Running = { command: Simple; peeled: Peeled; scope: Scope; depth: number };

type Trap = { script: string; isFilled: boolean; isOnExit: boolean; since: number; scope: Scope; depth: number };

const ASSIGNED_BY_EXPANSION = /\$\{([A-Za-z_]\w*):?=/g;

const DEEPEST = 5;
const DEEPEST_RUN = 8;
const MOST_RUNS = 2000;
const MOST_CALLS = 200;

const namesIn = (commands: Simple[]): string[] =>
  commands.flatMap((command) => [programOf(command.words[0]), ...namesIn(command.words.flatMap((word) => word.inner))]);

const piped = (commands: Simple[]): string[][] =>
  commands.map((command) => [programOf(command.words[0]), ...texts(command.words.slice(1))]);

const isSetting = (program: string, args: Word[]) => {
  const line = [program, ...texts(args)].join(" ");
  return /^(export|source|\.) |^kubectl config use|^(terraform|tofu) workspace select|^(kubectx|kubens) |^gcloud config (set|configurations activate)|^az account set/.test(
    line,
  );
};

type Options = { onMachine?: boolean; isElsewhere?: boolean; isKeptShell?: boolean; isUsedShell?: boolean };

export function readInvocations(text: string, cwd: string | undefined, options: Options = {}): Read {
  const read = readOnce(text, cwd, { ...options, isUsedShell: options.isKeptShell });
  const runsUnseen = !options.isKeptShell && read.invocations.some(({ program }) => RUNS_UNSEEN.has(program));
  return runsUnseen ? readOnce(text, cwd, { ...options, isKeptShell: true }) : read;
}

function readOnce(
  text: string,
  cwd: string | undefined,
  { onMachine = false, isElsewhere = false, isKeptShell = false, isUsedShell = false }: Options,
): Read {
  const invocations: Invocation[] = [];
  const folders = new Set<string>();
  const fetched = new Set<string>();
  const renamed = new Set<string>();
  let isLinked = false;
  let unreadable: string | undefined;
  const traps: Trap[] = [];
  const calling = new Set<Command>();
  let calls = 0;
  let runs = 0;
  const defined: Definition[] = [];
  const called = new Set<Command>();

  const reader = (depth: number): Reader => ({
    run: (command, scope) => run(command, scope, depth),
    define: (body, scope) => void defined.push({ body, scope, depth }),
  });

  function runCommands(commands: Simple[], scope: Scope, depth: number) {
    const { list, isTooDeep } = parse(commands);
    if (isTooDeep) unreadable ??= "commands nested too deeply";
    walk(list, scope, reader(depth));
  }

  function runScript(script: string, scope: Scope, depth: number) {
    if (depth > DEEPEST) return void (unreadable ??= "commands nested too deeply");
    const { commands, broken } = readScript(script);
    unreadable ??= broken;
    runCommands(commands, scope, depth);
  }

  function call(body: Command, scope: Scope, depth: number) {
    if (calling.has(body) || depth > DEEPEST) return;
    if (++calls > MOST_CALLS) return void (unreadable ??= "too many function calls");
    calling.add(body);
    called.add(body);
    const outer = new Map(scope.variables);
    const locals = scope.locals;
    scope.locals = new Set();
    walkCommand(body, scope, reader(depth + 1));
    for (const name of scope.locals) {
      const before = outer.get(name);
      if (before) scope.variables.set(name, before);
      else scope.variables.delete(name);
    }
    scope.locals = locals;
    calling.delete(body);
  }

  function assignLater(scope: Scope, later: Change[], { isOnExit }: { isOnExit: boolean }) {
    const isAllLost = later.some((change) => change.kind === "all");
    const assigned = later.flatMap((change) => (change.kind === "name" ? [change] : []));
    for (const [name, changes] of Map.groupBy(assigned, (change) => change.name)) {
      const values = [scope.variables.get(name), ...changes.map((change) => change.value)];
      const either = agreed(name, values, scope);
      const isKept = isOnExit || either === values[0];
      scope.variables.set(name, isKept ? either : lost(name, either));
    }
    if (isAllLost) forgetAll(scope);
  }

  function runTrap({ script, isFilled, isOnExit, since, scope, depth }: Trap, end: Scope) {
    const later = scope.history.slice(since);
    if (!isFilled) assignLater(scope, later, { isOnExit });
    const folders = later.flatMap((change) => (change.kind === "folder" ? [change.folder] : []));
    setFolders(scope, [...foldersOf(scope), ...folders]);
    scope.functions = new Map([...end.functions, ...scope.functions]);
    runScript(script, scope, depth);
  }

  function track(invocation: Invocation) {
    const { program, args, cwd, variables } = invocation;
    const note = (into: Set<string>, words: Word[]) => {
      for (const word of words) {
        const target = targetOf(word, cwd, variables);
        if (target.kind === "path") into.add(target.path);
      }
    };
    const noteEveryWay = (into: Set<string>, words: Word[]) => {
      for (const target of placesOf(words, invocation)) into.add(target.path);
    };
    noteEveryWay(fetched, downloadedBy(invocation));
    isLinked ||= program === "ln";
    if (program === "mkdir") note(folders, operands(args));
    if (program === "git" && args[0]?.text === "clone") note(folders, writtenTo(invocation));
    const copy = program === "mv" ? copyOf(invocation) : undefined;
    if (copy) noteEveryWay(renamed, [copy.into]);
  }

  function forChild(scope: Scope, { passed, cleared }: Peeled) {
    const child = fork(scope);
    const removed = cleared === "all" ? [...child.variables.keys(), "HOME"] : cleared;
    for (const name of removed) child.exports.delete(name);
    for (const name of [...passed, ...removed]) child.variables.set(name, unsure(name));
    child.hasUnseen ||= cleared === "all" || cleared.length > 0;
    return child;
  }

  function run(command: Simple, scope: Scope, depth: number) {
    if (depth > DEEPEST_RUN || ++runs > MOST_RUNS) return void (unreadable ??= "commands nested too deeply");
    for (const word of [...command.words, ...command.outputs]) {
      for (const inner of substitutionsOf(word.inner)) runCommands(inner, fork(scope), depth + 1);
    }
    const peeled = peel(command, scope, onMachine ? undefined : folders);
    if (onMachine || peeled.isNested || peeled.isSudo) distrustTmpdir(scope.variables);
    for (const script of peeled.scripts) runScript(script, forChild(scope, peeled), depth + 1);
    const [head, ...written] = peeled.words;
    if (!head && command.outputs.length === 0 && command.reads.length === 0) return;
    const named = head && expanded(head, scope.variables);
    const program = named ? basename(named.text.split(" ")[0]!) : "";
    if (named?.isDynamic && named.text.startsWith("$")) unreadable ??= "the program name is in a variable";
    const args = keepsAssignments(program) ? written : written.flatMap((word) => splitWord(word, scope.variables));
    const invocation: Invocation = {
      program,
      named: named?.text.split(" ")[0] ?? "",
      reads: command.reads,
      args,
      line: [...peeled.prefix, ...peeled.words],
      after: peeled.after,
      outputs: command.outputs,
      overwritten: command.overwritten,
      inputs: command.inputs,
      isVerbatimInput: command.isVerbatimInput,
      isFed: command.isFed || command.upstream.length > 0,
      cwd: peeled.cwd,
      alsoIn: peeled.alsoIn,
      variables: new Map(scope.variables),
      upstream: piped(command.upstream),
      inside: namesIn(peeled.words.flatMap((word) => word.inner)),
      around: peeled.around,
      fetched: new Set(fetched),
      moved: new Set(renamed),
      isRemote: onMachine || peeled.isNested,
      isNested: peeled.isNested,
      isAfterLink: isLinked,
      isSudo: peeled.isSudo,
      isInTrap: scope.isInTrap,
      onMachine,
    };
    invocations.push(invocation);
    for (const way of fromEveryFolder(invocation)) track(way);

    const here = { variables: scope.variables, cwd: invocation.cwd, isThere: invocation.isRemote };
    const values = new Map(exported(program, args, here));
    for (const name of reassigned(program, args)) assign(scope, name, values.get(name) ?? unsure(name));
    if (calling.size > 0) declareLocals(program, args, scope);
    for (const name of keepsAfterwards(program) ? peeled.passed : []) forget(scope, name);
    markExports(scope, program, args);
    forgetUnseen(invocation, command, scope);
    if (program === "cd" || program === "pushd" || program === "popd")
      changeFolder(scope, program, args, onMachine ? undefined : folders);
    if (mayChangeUnseen(program, args)) {
      forgetAll(scope);
      distrustTmpdir(scope.variables);
    }
    if (isSetting(program, args)) scope.after = [...scope.after, invocation.line];

    if (program === "exit" && peeled.prefix.length === 0) scope.isGone = true;
    const trap = program === "trap" ? trapped(args) : undefined;
    if (trap) {
      const { script, isOnExit } = trap;
      if (/^\$\{?\w+\}?$/.test(script.text.trim())) unreadable ??= "a trap runs text from a variable";
      const { around, prefix, isNested } = peeled;
      const snapshot = { ...fork(scope), around, prefix, isNested, isInTrap: true };
      const since = scope.history.length;
      const isFilled = script.isDynamic;
      traps.push({ script: script.text, isFilled, isOnExit, since, scope: snapshot, depth: depth + 1 });
    }

    runInside(invocation, { command, peeled, scope, depth });
    const body = head && !head.isDynamic ? scope.functions.get(head.text) : undefined;
    if (body) call(body, scope, depth);
  }

  function declareLocals(program: string, args: Word[], scope: Scope) {
    const isGlobal = args.some((word) => /^-\w*g/.test(word.text));
    if (program !== "local" && ((program !== "declare" && program !== "typeset") || isGlobal)) return;
    for (const word of args) {
      const [, name, operator] = /^([A-Za-z_]\w*)(\+?=|$)/.exec(word.text) ?? [];
      if (name === undefined) continue;
      scope.locals.add(name);
      if (operator === "") assign(scope, name, literal(""));
    }
  }

  function forgetUnseen({ program, args }: Invocation, command: Simple, scope: Scope) {
    if (program === "source" || program === ".") {
      const names = setBySourcing(args[0], scope.variables.keys());
      if (!names) forgetAll(scope);
      for (const name of names ?? []) forget(scope, name);
    }
    if (program === "printf" && args[0]?.text === "-v" && args[1]) forget(scope, args[1].text);
    for (const word of command.words) {
      if (!word.isDynamic) continue;
      for (const [, name] of word.text.matchAll(ASSIGNED_BY_EXPANSION)) mayStillBe(scope, name!);
    }
  }

  function runInside(invocation: Invocation, { command, peeled, scope, depth }: Running) {
    const { program, args } = invocation;
    const inside = { ...forChild(scope, peeled), cwd: peeled.cwd, around: peeled.around, prefix: peeled.prefix };
    for (const found of program === "find" ? executed(args) : []) {
      for (const { words, folder } of onEachRoot(found, findRoots(args))) {
        const there = fork(inside);
        if (folder) changeFolder(there, "cd", [literal("-P"), folder], undefined);
        run({ ...command, words, outputs: [], overwritten: [] }, there, depth + 1);
      }
    }
    const contained = inContainer(program, args);
    if (contained) {
      const prefix = [...peeled.prefix, ...contained.carrier];
      const around = [...peeled.around, ...texts(contained.carrier)];
      const remote = { ...inside, prefix, around, isNested: true };
      run({ ...command, words: contained.words, outputs: [], overwritten: [] }, remote, depth + 1);
    }
    const carried = scriptIn(invocation);
    if (!carried) return;
    const { script, carrier, isFilled } = carried;
    if (program === "eval" && args.some((word) => word.isDynamic)) unreadable ??= "eval runs text from a variable";
    if (program !== "eval" && /^\$\{?\w+\}?$/.test(script.trim())) unreadable ??= "a shell runs text from a variable";
    const around = [...peeled.around, ...texts(carrier)];
    const prefix = [...peeled.prefix, ...carrier];
    const isNested = inside.isNested || logsIn(program);
    const isAway = isNested || peeled.isSudo;
    const child = { ...inside, around, prefix, isNested };
    if (program === "eval") return runEval(script, { args, child, scope, depth });
    child.hasUnseen ||= isAway;
    if (!isFilled) forgetUnexported(child, { isAway });
    child.functions = new Map();
    runScript(script, child, depth + 1);
  }

  function runEval(script: string, { args, child, scope, depth }: Evaluating) {
    runScript(script, child, depth + 1);
    join(scope, [child, scope]);
    if (args.some((word) => word.isDynamic)) forgetAll(scope);
  }

  const start: Scope = {
    cwd,
    alsoIn: [],
    previous: undefined,
    stack: [],
    variables: new Map(),
    exports: new Set(),
    isExportingAll: false,
    locals: new Set(),
    functions: new Map(),
    history: [],
    isGone: false,
    hasUnseen: isUsedShell || onMachine || isElsewhere,
    isInTrap: false,
    loops: 0,
    prefix: [],
    around: [],
    after: [],
    isNested: isElsewhere,
    isSudo: false,
  };
  if (isKeptShell || mayChangeTmpdir(text)) distrustTmpdir(start.variables);
  runScript(text, start, 0);
  for (let trapAt = 0, definedAt = 0; trapAt < traps.length || definedAt < defined.length;) {
    if (trapAt < traps.length) runTrap(traps[trapAt++]!, start);
    else {
      const { body, scope, depth } = defined[definedAt++]!;
      if (!called.has(body)) walkCommand(body, scope, reader(depth));
    }
  }
  return { invocations, unreadable };
}
