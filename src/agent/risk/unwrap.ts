import { valuedBy } from "~/agent/risk/flags.ts";
import {
  ASSIGNMENT,
  assign,
  assignedValue,
  distrustTmpdir,
  forget,
  moved,
  type Scope,
  unsure,
} from "~/agent/risk/scope.ts";
import type { Simple, Word } from "~/agent/risk/shell.ts";
import { afterFlags, literal, programOf, texts } from "~/agent/risk/words.ts";

export type Peeled = Scope & {
  words: Word[];
  passed: string[];
  cleared: "all" | string[];
  scripts: string[];
  folders: ReadonlySet<string> | undefined;
};

const KEYWORDS = new Set(["if", "then", "else", "elif", "fi", "while", "until", "do", "done", "{", "}", "!", "esac"]);
const HEADERS = new Set(["for", "select", "case", "function"]);
const SHELL_WORDS = new Set([...KEYWORDS, "time", "-p"]);
const ELEMENT = /^([A-Za-z_]\w*)\[[^\]]*\]\+?=/;

const WRAPPERS = {
  nohup: [],
  setsid: [],
  time: [],
  command: [],
  builtin: [],
  exec: [],
  caffeinate: ["-t", "-w"],
  stdbuf: [],
  nice: ["-n"],
  ionice: ["-c", "-n"],
  timeout: ["-s", "-k", "--signal", "--kill-after"],
  gtimeout: ["-s", "-k", "--signal", "--kill-after"],
  env: ["-u"],
  sshpass: ["-p", "-f", "-d", "-P"],
  sudo: ["-u", "-g", "-h", "-p", "-C", "-r", "-t", "-U"],
  doas: ["-u", "-C"],
  xargs: ["-I", "-n", "-P", "-L", "-d", "-E", "-s", "-a"],
} satisfies Record<string, string[]>;

const RUNNERS = [
  ["ekconf", "exec"],
  ["mise", "exec"],
  ["mise", "x"],
  ["aws-vault", "exec"],
  ["doppler", "run"],
  ["op", "run"],
];

const PREFIXES = [
  ["npx"],
  ["bunx"],
  ["pnpm", "exec"],
  ["pnpm", "dlx"],
  ["yarn", "exec"],
  ["yarn", "dlx"],
  ["npm", "exec"],
  ["bun", "x"],
  ["uv", "run"],
  ["poetry", "run"],
  ["pipenv", "run"],
  ["bundle", "exec"],
  ["python", "-m"],
  ["python3", "-m"],
];

export function peel(command: Simple, scope: Scope, folders: ReadonlySet<string> | undefined): Peeled {
  const peeled: Peeled = { ...scope, words: [...command.words], passed: [], cleared: [], scripts: [], folders };
  const assigned = new Map<string, Word>();
  const { words } = peeled;
  while (words[0]) {
    const first = words[0];
    if (KEYWORDS.has(first.text)) words.shift();
    else if (HEADERS.has(first.text)) {
      const counter = words[1]?.text;
      if ((first.text === "for" || first.text === "select") && counter) forget(scope, counter);
      words.length = 0;
    } else if (ELEMENT.test(first.text)) {
      words.shift();
      const name = ELEMENT.exec(first.text)![1]!;
      assigned.set(name, unsure(name));
    } else if (ASSIGNMENT.test(first.text)) {
      words.shift();
      const [, name] = ASSIGNMENT.exec(first.text)!;
      const here = {
        variables: new Map([...scope.variables, ...assigned]),
        cwd: peeled.alsoIn.length > 0 ? undefined : peeled.cwd,
        isThere: folders === undefined || peeled.isNested,
      };
      assigned.set(name!, first.text.startsWith(`${name}+=`) ? unsure(name!) : assignedValue(first, here));
      peeled.prefix = [...peeled.prefix, first];
      peeled.around = [...peeled.around, first.text];
    } else if (!unwrap(peeled)) break;
  }
  const isLasting = command.words.every(
    ({ text }) => SHELL_WORDS.has(text) || ASSIGNMENT.test(text) || ELEMENT.test(text),
  );
  if (!isLasting) peeled.passed = [...assigned.keys()];
  else for (const [name, value] of assigned) assign(scope, name, value);
  return peeled;
}

function strip(peeled: Peeled, count: number) {
  peeled.prefix = [...peeled.prefix, ...peeled.words.splice(0, count)];
}

function unwrap(peeled: Peeled) {
  const { words } = peeled;
  const program = programOf(words[0]);
  if (first(words, RUNNERS)) {
    const dashes = words.findIndex((word) => word.text === "--");
    if (dashes < 0) return false;
    peeled.around = [...peeled.around, ...texts(words.slice(0, dashes + 1))];
    strip(peeled, dashes + 1);
    return true;
  }
  const prefixed = prefixLength(words);
  if (prefixed) {
    strip(peeled, prefixed);
    while (words[0]?.text.startsWith("-")) strip(peeled, 1);
    return words.length > 0;
  }
  if (!Object.hasOwn(WRAPPERS, program)) return false;
  const valued: readonly string[] = WRAPPERS[program as keyof typeof WRAPPERS];
  if (program === "command" && words[1]?.text.startsWith("-v")) return false;
  strip(peeled, 1);
  peeled.isSudo ||= program === "sudo" || program === "doas";
  while (words[0]?.text.startsWith("-") && words[0].text !== "--") {
    const { text } = words[0];
    strip(peeled, 1);
    const folder = program === "env" ? /^(?:-C|--chdir=?)(.*)$/.exec(text) : null;
    if (folder) {
      const target = folder[1] ? literal(folder[1]) : words[0];
      peeled.alsoIn = peeled.alsoIn.map((cwd) => moved({ ...peeled, cwd }, target, { folders: peeled.folders }));
      peeled.cwd = moved(peeled, target, { folders: peeled.folders });
      if (!folder[1]) strip(peeled, 1);
      continue;
    }
    if (program === "env" && /^(-|-[A-Za-z]*i[A-Za-z]*|--ignore-environment)$/.test(text)) {
      distrustTmpdir(peeled.variables);
      peeled.cleared = "all";
    }
    const unset = program === "env" ? /^(?:-u|--unset=?)(.*)$/.exec(text) : null;
    const removed = unset && (unset[1] || words[0]?.text);
    if (removed && peeled.cleared !== "all") peeled.cleared = [...peeled.cleared, removed];
    if (program === "env" && text === "-S") peeled.scripts.push(words[0]?.text ?? "");
    if ((program === "env" && text === "-S") || valued.includes(text)) strip(peeled, 1);
  }
  if (words[0]?.text === "--") strip(peeled, 1);
  if (program === "timeout" || program === "gtimeout") strip(peeled, 1);
  if (program === "xargs" && words.length > 0) words.push({ ...literal("$input"), isDynamic: true });
  return true;
}

function first(words: Word[], starts: string[][]) {
  return starts.find((start) =>
    start.every((part, at) => (at === 0 ? programOf(words[at]) : words[at]?.text) === part),
  );
}

function prefixLength(words: Word[]) {
  const program = programOf(words[0]);
  const verbAt = 1 + afterFlags(words.slice(1), valuedBy(program));
  for (const [name, verb] of PREFIXES) {
    if (name !== program) continue;
    if (verb === undefined) return 1;
    const at = verb.startsWith("-") ? 1 : verbAt;
    if (words[at]?.text === verb) return at + 1;
  }
  return 0;
}
