import { valuedBy } from "~/agent/risk/flags.ts";
import type { Word } from "~/agent/risk/shell.ts";
import { logsIn, sshCall } from "~/agent/risk/ssh.ts";
import { afterFlags, literal, programOf, REMOVERS, texts } from "~/agent/risk/words.ts";

export const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish"]);
const CONTAINER_TOOLS = new Set(["docker", "podman", "docker-compose", "podman-compose", "kubectl", "oc"]);

export function scriptIn(program: string, args: Word[], inputs: string[]) {
  if (program === "eval") return { script: texts(args).join(" "), carrier: [] };
  if (logsIn(program)) {
    const { before, command } = sshCall(program, args);
    const script = command.length > 0 ? texts(command).join(" ") : inputs.join("\n") || undefined;
    return script === undefined ? undefined : { script, carrier: [literal(program), ...before] };
  }
  if (!SHELLS.has(program)) return undefined;
  const flag = args.findIndex((word) => /^-[a-z]*c[a-z]*$/.test(word.text));
  const isFedByText = flag < 0 && args.every((word) => word.text.startsWith("-"));
  const script = flag >= 0 ? args[flag + 1]?.text : isFedByText ? inputs.join("\n") || undefined : undefined;
  return script === undefined ? undefined : { script, carrier: [] };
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
