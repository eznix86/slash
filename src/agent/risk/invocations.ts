import { basename } from "node:path";
import { executed, inContainer, onEachRoot, scriptIn } from "~/agent/risk/inner-scripts.ts";
import { targetOf } from "~/agent/risk/place.ts";
import {
  changeFolder,
  distrustTmpdir,
  expanded,
  exported,
  fork,
  keepsAssignments,
  mayChangeTmpdir,
  mayChangeUnseen,
  moved,
  reassigned,
  RUNS_UNSEEN,
  type Scope,
  unsure,
} from "~/agent/risk/scope.ts";
import { readScript, type Simple, type Word } from "~/agent/risk/shell.ts";
import { logsIn } from "~/agent/risk/ssh.ts";
import { type Peeled, peel } from "~/agent/risk/unwrap.ts";
import { findRoots, operands, programOf, texts } from "~/agent/risk/words.ts";
import { copyOf, downloadedBy, writtenTo } from "~/agent/risk/written.ts";

export type Invocation = {
  program: string;
  args: Word[];
  line: Word[];
  after: Word[][];
  outputs: Word[];
  overwritten: Word[];
  inputs: string[];
  isFed: boolean;
  cwd: string | undefined;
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
  onMachine: boolean;
};

export type Read = { invocations: Invocation[]; unreadable: string | undefined };

type Running = { command: Simple; peeled: Peeled; scope: Scope; depth: number };

const DEEPEST = 5;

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

type Options = { onMachine?: boolean; isElsewhere?: boolean; isKeptShell?: boolean };

export function readInvocations(text: string, cwd: string | undefined, options: Options = {}): Read {
  const read = readOnce(text, cwd, options);
  const runsUnseen = !options.isKeptShell && read.invocations.some(({ program }) => RUNS_UNSEEN.has(program));
  return runsUnseen ? readOnce(text, cwd, { ...options, isKeptShell: true }) : read;
}

function readOnce(
  text: string,
  cwd: string | undefined,
  { onMachine = false, isElsewhere = false, isKeptShell = false }: Options,
): Read {
  const invocations: Invocation[] = [];
  const folders = new Set<string>();
  const fetched = new Set<string>();
  const renamed = new Set<string>();
  let isLinked = false;
  let unreadable: string | undefined;

  function runScript(script: string, scope: Scope, depth: number) {
    if (depth > DEEPEST) return void (unreadable ??= "commands nested too deeply");
    const { commands, broken } = readScript(script);
    unreadable ??= broken;
    const frames: { id: number; scope: Scope }[] = [];
    for (const command of commands) {
      let shared = 0;
      while (shared < frames.length && frames[shared]!.id === command.subshells[shared]) shared++;
      frames.length = shared;
      for (const id of command.subshells.slice(shared)) frames.push({ id, scope: fork(frames.at(-1)?.scope ?? scope) });
      run(command, frames.at(-1)?.scope ?? scope, depth);
    }
  }

  function track(invocation: Invocation) {
    const { program, args, cwd, variables } = invocation;
    const note = (into: Set<string>, words: Word[]) => {
      for (const word of words) {
        const target = targetOf(word, cwd, variables);
        if (target.kind === "path") into.add(target.path);
      }
    };
    note(fetched, downloadedBy(invocation));
    isLinked ||= program === "ln";
    if (program === "mkdir") note(folders, operands(args));
    if (program === "git" && args[0]?.text === "clone") note(folders, writtenTo(invocation));
    const copy = program === "mv" ? copyOf(invocation) : undefined;
    if (copy) note(renamed, [copy.into]);
  }

  function forChild(scope: Scope, { passed }: Peeled) {
    const child = fork(scope);
    for (const name of passed) child.variables.set(name, unsure(name));
    return child;
  }

  function run(command: Simple, scope: Scope, depth: number) {
    for (const word of [...command.words, ...command.outputs]) {
      for (const inner of word.inner) run(inner, fork(scope), depth + 1);
    }
    const peeled = peel(command, scope, onMachine ? undefined : folders);
    if (onMachine || peeled.isNested || peeled.isSudo) distrustTmpdir(scope.variables);
    for (const script of peeled.scripts) runScript(script, forChild(scope, peeled), depth + 1);
    const [head, ...args] = peeled.words;
    if (!head && command.outputs.length === 0) return;
    const named = head && expanded(head, scope.variables);
    const program = named ? basename(named.text.split(" ")[0]!) : "";
    if (named?.isDynamic && named.text.startsWith("$")) unreadable ??= "the program name is in a variable";
    const invocation: Invocation = {
      program,
      args,
      line: [...peeled.prefix, ...peeled.words],
      after: peeled.after,
      outputs: command.outputs,
      overwritten: command.overwritten,
      inputs: command.inputs,
      isFed: command.isFed || command.upstream.length > 0,
      cwd: peeled.cwd,
      variables: scope.variables,
      upstream: piped(command.upstream),
      inside: namesIn(peeled.words.flatMap((word) => word.inner)),
      around: peeled.around,
      fetched: new Set(fetched),
      moved: new Set(renamed),
      isRemote: onMachine || peeled.isNested,
      isNested: peeled.isNested,
      isAfterLink: isLinked,
      isSudo: peeled.isSudo,
      onMachine,
    };
    invocations.push(invocation);
    track(invocation);

    const here = { variables: scope.variables, cwd: invocation.cwd, isThere: invocation.isRemote };
    const values = new Map(exported(program, args, here));
    for (const name of reassigned(program, args)) scope.variables.set(name, values.get(name) ?? unsure(name));
    for (const name of keepsAssignments(program) ? peeled.passed : []) scope.variables.set(name, unsure(name));
    if (program === "cd" || program === "pushd" || program === "popd")
      changeFolder(scope, program, args, onMachine ? undefined : folders);
    if (mayChangeUnseen(program, args)) distrustTmpdir(scope.variables);
    if (isSetting(program, args)) scope.after = [...scope.after, invocation.line];

    runInside(invocation, { command, peeled, scope, depth });
  }

  function runInside({ program, args }: Invocation, { command, peeled, scope, depth }: Running) {
    const inside = { ...forChild(scope, peeled), cwd: peeled.cwd, around: peeled.around, prefix: peeled.prefix };
    for (const found of program === "find" ? executed(args) : []) {
      for (const { words, folder } of onEachRoot(found, findRoots(args))) {
        const cwd = folder ? moved(inside, folder, { folders: undefined }) : inside.cwd;
        run({ ...command, words, outputs: [], overwritten: [] }, { ...inside, cwd }, depth + 1);
      }
    }
    const contained = inContainer(program, args);
    if (contained) {
      const prefix = [...peeled.prefix, ...contained.carrier];
      const around = [...peeled.around, ...texts(contained.carrier)];
      const remote = { ...inside, prefix, around, isNested: true };
      run({ ...command, words: contained.words, outputs: [], overwritten: [] }, remote, depth + 1);
    }
    const carried = scriptIn(program, args, command.inputs);
    if (!carried) return;
    const { script, carrier } = carried;
    if (program === "eval" && args.some((word) => word.isDynamic)) unreadable ??= "eval runs text from a variable";
    if (program !== "eval" && /^\$\{?\w+\}?$/.test(script.trim())) unreadable ??= "a shell runs text from a variable";
    const around = [...peeled.around, ...texts(carrier)];
    const prefix = [...peeled.prefix, ...carrier];
    runScript(script, { ...inside, around, prefix, isNested: inside.isNested || logsIn(program) }, depth + 1);
  }

  const start: Scope = {
    cwd,
    previous: undefined,
    stack: [],
    variables: new Map(),
    prefix: [],
    around: [],
    after: [],
    isNested: isElsewhere,
    isSudo: false,
  };
  if (isKeptShell || mayChangeTmpdir(text)) distrustTmpdir(start.variables);
  runScript(text, start, 0);
  return { invocations, unreadable };
}
