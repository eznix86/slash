import type { Invocation } from "~/agent/risk/invocations.ts";
import { targetsOf } from "~/agent/risk/place.ts";
import { has, operands } from "~/agent/risk/words.ts";

const DOWNLOADERS = ["curl", "wget"];
const SHELL = /^(sh|bash|zsh|dash|ksh|fish)$/;
const INTERPRETERS = /^(sh|bash|zsh|dash|ksh|fish|source|\.|eval|python[\d.]*|node|bun|deno|ruby|perl|php)$/;

function runsItsInput({ program, args }: Invocation) {
  if (has(args, "-c", "-m", "-e", "-p", "--eval", "--print", "-n")) return false;
  if (SHELL.test(program) && (has(args, "-") || args.some((word) => /^-[a-z]*s[a-z]*$/.test(word.text)))) return true;
  return args.every((word) => word.text.startsWith("-") || word.text === "run");
}

function runsAFetchedFile({ program, args, line, cwd, variables, fetched }: Invocation) {
  const head = line.at(-args.length - 1);
  const script = INTERPRETERS.test(program) ? operands(args).find((word) => word.text !== "run") : undefined;
  const run = head?.text.includes("/") || fetched.size > 0 ? [head, script] : [script];
  return run.some((word) => {
    const targets = word ? targetsOf(word, cwd, variables) : [];
    return targets.some((target) => target.kind === "path" && fetched.has(target.path));
  });
}

export function remoteScript(invocation: Invocation) {
  if (runsAFetchedFile(invocation)) return true;
  const { program, upstream, inside } = invocation;
  if (!INTERPRETERS.test(program)) return false;
  const isDownload = (name: string | undefined) => DOWNLOADERS.includes(name ?? "");
  if (upstream.some(([name]) => isDownload(name)) && runsItsInput(invocation)) return true;
  return inside.some(isDownload) && /^(sh|bash|zsh|dash|ksh|source|\.|eval)$/.test(program);
}
