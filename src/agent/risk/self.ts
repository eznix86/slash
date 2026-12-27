import { basename } from "node:path";
import type { Invocation } from "~/agent/risk/invocations.ts";
import { followed, toolPath } from "~/agent/risk/place.ts";
import type { Word } from "~/agent/risk/shell.ts";
import { literal, texts } from "~/agent/risk/words.ts";
import { shellQuoted } from "~/support/shell-quoted.ts";

const SETTINGS_WORDS = /^(settings|setting|config|configs)$/i;
const MACHINE_WORDS = /^(machines|machine)$/i;
const TASK_WORDS = /^(tasks|task)$/i;
const SESSION_WORDS = /^(sessions|session|s)$/i;
const ALWAYS_CHANGES = /^(providers|provider|p|update)$/i;
const BEFORE_THE_WORD = /^(global|g|new|n|chat|c)$/i;
const VALUED_FLAGS = /^(--session|--model)$/;
const BACKGROUND_FLAGS = /^(--background|-[a-z]*b[a-z]*)$/;

type Called = Pick<Invocation, "program" | "args" | "named" | "cwd">;

function isSlash({ named, cwd }: Called) {
  if (named === "/" || basename(named) === "slash") return true;
  if (!named.includes("/") || cwd === undefined || basename(process.execPath) === "bun") return false;
  return followed(toolPath(named, cwd)) === followed(process.execPath);
}

function slashCall(invocation: Called) {
  if (!isSlash(invocation)) return undefined;
  const words = texts(invocation.args);
  const found = words.findIndex(
    (word, index) => !word.startsWith("-") && !BEFORE_THE_WORD.test(word) && !VALUED_FLAGS.test(words[index - 1] ?? ""),
  );
  const at = found < 0 ? words.length : found;
  const isBackground = words.slice(0, at).some((word) => BACKGROUND_FLAGS.test(word));
  return { before: invocation.args.slice(0, at), args: invocation.args.slice(at), isBackground };
}

const asScript = (words: Word[]) =>
  words.length === 1
    ? words[0]!.text
    : words.map((word) => (word.isDynamic ? `"${word.text}"` : shellQuoted(word.text))).join(" ");

export function shellOfSlash(invocation: Called) {
  const call = slashCall(invocation);
  const [start, ...rest] = call?.args ?? [];
  if (!call || !start?.text.startsWith("!")) return undefined;
  const words = start.text === "!" ? rest : [{ ...start, text: start.text.slice(1) }, ...rest];
  if (words.length === 0) return undefined;
  const carrier = [literal(invocation.named), ...call.before];
  return { script: asScript(words), carrier, isFilled: words.some((word) => word.isDynamic) };
}

export function hidesItsCommand(invocation: Invocation, isReadable: (script: string) => boolean) {
  if (invocation.isRemote) return false;
  const [start] = slashCall(invocation)?.args ?? [];
  if (start?.isDynamic && !start.text.startsWith("!")) return true;
  const shell = shellOfSlash(invocation);
  if (!shell) return false;
  return invocation.args.some((word) => word.text === "$input") || !isReadable(shell.script);
}

const operandCount = (words: string[]) => words.filter((word) => !word.startsWith("-")).length;

export function changesSlash(invocation: Invocation) {
  const call = slashCall(invocation);
  if (invocation.isRemote || !call) return false;
  const [word = "", ...rest] = texts(call.args);
  if (SETTINGS_WORDS.test(word)) return operandCount(rest) === 2;
  if (MACHINE_WORDS.test(word)) return /^(add|remove)$/i.test(rest[0] ?? "");
  return ALWAYS_CHANGES.test(word) && !rest.some((one) => one === "--help" || one === "-h");
}

export function movesSlashWork(invocation: Invocation) {
  const call = slashCall(invocation);
  if (invocation.isRemote || !call) return false;
  const [word = "", next = ""] = texts(call.args);
  if (call.isBackground || (/^b$/i.test(word) && next !== "")) return true;
  if (TASK_WORDS.test(word)) return /^stop$/i.test(next);
  return /^cron$/i.test(word) && /^remove$/i.test(next);
}

export function losesSlashWork(invocation: Invocation) {
  const call = slashCall(invocation);
  if (invocation.isRemote || !call) return false;
  const [word = "", ...rest] = texts(call.args);
  if (/^undo$/i.test(word)) return rest.includes("--yes");
  return SESSION_WORDS.test(word) && /^delete$/i.test(rest[0] ?? "");
}

export const startsSlash = (invocation: Invocation) => !invocation.isRemote && isSlash(invocation);
