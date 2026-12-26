import { basename } from "node:path";
import { valuedBy } from "~/agent/risk/flags.ts";
import { SHELLS } from "~/agent/risk/inner-scripts.ts";
import { type Invocation, readInvocations } from "~/agent/risk/invocations.ts";
import type { At } from "~/agent/risk/place.ts";
import { readScript } from "~/agent/risk/shell.ts";
import { afterFlags } from "~/agent/risk/words.ts";

export type PendingLine = { at: At; begun: string; isUnsure: boolean };

export type ShellLine = { kind: "read" | "variable" | "history"; text: string; at: At } | { kind: "unread" };

const LOST: At = { kind: "lost" };
const ELSEWHERE: At = { kind: "elsewhere" };

export const UNKNOWN_LINE: PendingLine = { at: LOST, begun: "", isUnsure: false };

const ENTERS = new Set(["enter", "ctrl+j", "ctrl+m", "ctrl+o"]);
const KEEPS_THE_LINE = new Set(["ctrl+d", "ctrl+l"]);
const BECOMES_ANOTHER = new Set(["sudo", "doas"]);
const MOVES = new Set(["cd", "pushd", "popd"]);
const CONTINUED = /(?<!\\)(\\\\)*\\$/;
const NAMED_BY_A_VARIABLE = /^[$`]/;
const EXPANDED = /^[^\s="]/;
const NOT_AFTER = /(\$|\$\{|\[)$/;

const isPrompting = ({ program, args }: Invocation) =>
  SHELLS.has(program) && args.every(({ text }) => text.startsWith("-") && !/^-[a-z]*c/.test(text));

const isLoggingIn = ({ program, args }: Invocation) =>
  program === "su" || (program === "ssh" && afterFlags(args, valuedBy("ssh")) === args.length - 1);

function shellStartedBy(line: string, invocations: Invocation[]): At["kind"] | undefined {
  const first = readScript(line).commands[0]?.words[0]?.text;
  if (invocations.length === 0 && first && BECOMES_ANOTHER.has(basename(first))) return "lost";
  if (invocations.some(isLoggingIn)) return "elsewhere";
  const prompting = invocations.find(isPrompting);
  if (!prompting) return undefined;
  if (prompting.isRemote) return "elsewhere";
  return prompting.isSudo ? "lost" : "known";
}

const movesAway = (invocations: Invocation[]) => invocations.some(({ program }) => MOVES.has(program));

function placeAfter(line: string, at: At): At {
  if (at.kind === "elsewhere") return at;
  try {
    const { invocations } = readInvocations(line, at.kind === "known" ? at.folder : undefined);
    const shell = shellStartedBy(line, invocations);
    if (shell === "elsewhere") return ELSEWHERE;
    return shell || movesAway(invocations) ? LOST : at;
  } catch {
    return LOST;
  }
}

export function startingLine(command: string | undefined, folder: string): PendingLine {
  const fresh: PendingLine = { at: { kind: "known", folder }, begun: "", isUnsure: false };
  if (command === undefined) return fresh;
  try {
    const { invocations } = readInvocations(command, folder);
    const shell = shellStartedBy(command, invocations);
    if (shell === "elsewhere") return { ...fresh, at: ELSEWHERE };
    return shell === "known" && !movesAway(invocations) ? fresh : UNKNOWN_LINE;
  } catch {
    return UNKNOWN_LINE;
  }
}

function expandsHistory(text: string) {
  if (text.startsWith("^")) return true;
  let quote: "'" | '"' | undefined;
  for (let at = 0; at < text.length; at++) {
    const character = text[at]!;
    if (quote === "'") quote = character === "'" ? undefined : quote;
    else if (character === "\\") at++;
    else if (character === "'" && !quote) quote = "'";
    else if (character === '"') quote = quote ? undefined : '"';
    else if (character === "!" && EXPANDED.test(text.slice(at + 1)) && !NOT_AFTER.test(text.slice(0, at))) return true;
  }
  return false;
}

function lineOf(text: string, at: At): ShellLine {
  if (expandsHistory(text)) return { kind: "history", text, at };
  try {
    const { invocations } = readInvocations(text, at.kind === "known" ? at.folder : undefined);
    const isHidden = invocations.some(({ program }) => NAMED_BY_A_VARIABLE.test(program));
    return { kind: isHidden ? "variable" : "read", text, at };
  } catch {
    return { kind: "unread" };
  }
}

export function typedInto(line: PendingLine, lines: string[], keys: string[]) {
  const run: ShellLine[] = [];
  let { at, begun, isUnsure } = line;
  let isEntered = false;

  function enter() {
    isEntered = true;
    if (CONTINUED.test(begun)) return void (begun = begun.slice(0, -1));
    if (isUnsure) {
      run.push({ kind: "unread" });
      at = at.kind === "elsewhere" ? at : LOST;
    } else if (begun.trim()) {
      run.push(lineOf(begun, at));
      at = placeAfter(begun, at);
    }
    begun = "";
    isUnsure = false;
  }
  function type(text: string) {
    begun += text;
    isUnsure ||= text.includes("\t");
  }

  function press(key: string) {
    if (ENTERS.has(key)) enter();
    else if (key === "ctrl+c") {
      begun = "";
      isUnsure = false;
    } else if (key === "ctrl+u") begun = "";
    else if (key === "space") type(" ");
    else if (key === "backspace") begun = begun.slice(0, -1);
    else if (!KEEPS_THE_LINE.has(key)) isUnsure = true;
  }

  for (const [index, text] of lines.entries()) {
    if (index > 0) enter();
    type(text);
  }
  for (const key of keys) press(key.toLowerCase());
  return { run, isEntered, after: { at, begun, isUnsure } satisfies PendingLine };
}
