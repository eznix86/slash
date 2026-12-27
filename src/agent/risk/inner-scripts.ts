import { valuedBy } from "~/agent/risk/flags.ts";
import type { Invocation } from "~/agent/risk/invocations.ts";
import type { Word } from "~/agent/risk/shell.ts";
import { shellOfSlash } from "~/agent/risk/self.ts";
import { logsIn, sshCall } from "~/agent/risk/ssh.ts";
import { afterFlags, literal, programOf, REMOVERS, texts } from "~/agent/risk/words.ts";

export const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish"]);
const CONTAINER_TOOLS = new Set(["docker", "podman", "docker-compose", "podman-compose", "kubectl", "oc"]);

type Carried = Pick<Invocation, "program" | "args" | "inputs" | "isVerbatimInput" | "named" | "cwd">;

export function scriptIn(invocation: Carried) {
  const { program, args, inputs, isVerbatimInput } = invocation;
  const ofSlash = shellOfSlash(invocation);
  if (ofSlash) return ofSlash;
  const isFilledIn = (words: Word[]) => (words.length > 0 ? words.some((word) => word.isDynamic) : !isVerbatimInput);
  if (program === "eval") return { script: texts(args).join(" "), carrier: [], isFilled: true };
  if (logsIn(program)) {
    const { before, command } = sshCall(program, args);
    const script = command.length > 0 ? texts(command).join(" ") : inputs.join("\n") || undefined;
    if (script === undefined) return undefined;
    return { script, carrier: [literal(program), ...before], isFilled: isFilledIn(command) };
  }
  if (!SHELLS.has(program)) return undefined;
  const flag = args.findIndex((word) => /^-[a-z]*c[a-z]*$/.test(word.text));
  const isFedByText = flag < 0 && args.every((word) => word.text.startsWith("-"));
  const script = flag >= 0 ? args[flag + 1]?.text : isFedByText ? inputs.join("\n") || undefined : undefined;
  if (script === undefined) return undefined;
  return { script, carrier: [], isFilled: isFilledIn(flag >= 0 ? [args[flag + 1]!] : []) };
}

const VENV_NAMES = ["PATH", "PS1", "VIRTUAL_ENV", "VIRTUAL_ENV_PROMPT", "PYTHONHOME"];

const SOURCED = [
  { file: /(^|\/)bin\/activate$/, names: /^(_OLD_VIRTUAL_\w*)$/, always: VENV_NAMES },
  {
    file: /^(~|\$HOME|\$\{HOME\}|\$NVM_DIR|\$\{NVM_DIR\})(\/\.nvm)?\/nvm\.sh$/,
    names: /^NVM_/,
    always: ["PATH", "MANPATH"],
  },
  { file: /^(~|\$HOME|\$\{HOME\})\/\.cargo\/env$/, names: /^$/, always: ["PATH"] },
];

export function setBySourcing(file: Word | undefined, known: Iterable<string>) {
  const found = file && SOURCED.find((one) => one.file.test(file.text));
  return found && [...new Set([...found.always, ...[...known].filter((name) => found.names.test(name))])];
}

export function trapped(args: Word[]) {
  const [script, ...signals] = args[0]?.text === "--" ? args.slice(1) : args;
  if (!script || signals.length === 0 || script.text === "" || script.text.startsWith("-")) return undefined;
  return { script, isOnExit: signals.some((signal) => /^(EXIT|0)$/i.test(signal.text)) };
}

export function inContainer(program: string, args: Word[]) {
  if (!CONTAINER_TOOLS.has(program)) return undefined;
  const valued = valuedBy(program);
  let at = afterFlags(args, valued);
  if (args[at]?.text === "compose") at += 1 + afterFlags(args.slice(at + 1), valued);
  const verb = args[at]?.text;
  const isCluster = program === "kubectl" || program === "oc";
  if (verb !== "exec" && (verb !== "run" || isCluster)) return undefined;
  const dashes = isCluster ? args.findIndex((word) => word.text === "--") : -1;
  let start = dashes + 1;
  if (dashes < 0) {
    const target = at + 1 + afterFlags(args.slice(at + 1), valued);
    start = args[target + 1]?.text === "--" ? target + 2 : target + 1;
  }
  const words = args.slice(start);
  return words.length > 0 ? { words, carrier: [literal(program), ...args.slice(0, start)] } : undefined;
}

type Executed = { words: Word[]; isThere: boolean };

export function executed(args: Word[]) {
  const found: Executed[] = [];
  for (let at = 0; at < args.length; at++) {
    if (!["-exec", "-execdir", "-ok"].includes(args[at]!.text)) continue;
    const end = args.findIndex((word, index) => index > at && (word.text === ";" || word.text === "+"));
    const words = args.slice(at + 1, end < 0 ? args.length : end);
    found.push({ words, isThere: args[at]!.text === "-execdir" });
  }
  return found;
}

export function onEachRoot({ words, isThere }: Executed, roots: Word[]) {
  if (REMOVERS.has(programOf(words[0]))) return [{ words, folder: undefined }];
  return roots.map((root) => ({
    folder: isThere ? root : undefined,
    words: words.map((word) =>
      word.text.includes("{}") ? { ...root, text: word.text.replaceAll("{}", isThere ? "." : root.text) } : word,
    ),
  }));
}
