import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { remoteScript } from "~/agent/risk/downloads.ts";
import type { Invocation } from "~/agent/risk/invocations.ts";
import { followed } from "~/agent/risk/place.ts";
import { namesPrivate } from "~/agent/risk/secrets.ts";
import type { Word } from "~/agent/risk/shell.ts";
import type { Install } from "~/inspect/install.ts";

const SHELLS = /^(sh|bash|zsh|dash|ksh|fish|source|\.)$/;
const DOWNLOADERS = new Set(["curl", "wget"]);
const RUNS_CODE = /^(python[\d.]*|node|bun|deno|ruby|perl|php)$/;
const SHEBANG = /^#!.*\b(sh|bash|zsh|dash|ksh|fish)\b/;

const refused = (name: string, finding: string): Install => ({ kind: "refused", name, finding });

const NOT_THERE = "it is not there yet, so it cannot be read";
export const WHICH_FOLDER = "slash cannot tell which folder it is in";

export function pathOf(word: string, folder: string) {
  return word.startsWith("~/") ? resolve(homedir(), word.slice(2)) : resolve(folder, word);
}

export function isShellScript(path: string) {
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return false;
  if (path.endsWith(".sh")) return true;
  const bytes = Buffer.alloc(128);
  const file = openSync(path, "r");
  try {
    const length = readSync(file, bytes);
    return SHEBANG.test(bytes.toString("utf8", 0, length).split("\n")[0]!);
  } finally {
    closeSync(file);
  }
}

function addressesIn(words: Word[]): string[] {
  return words.flatMap((word) =>
    word.inner.flatMap((command) => [
      ...(DOWNLOADERS.has(command.words[0]?.text ?? "") ? command.words.map((one) => one.text) : []),
      ...addressesIn(command.words),
    ]),
  );
}

function fromAddress(invocation: Invocation): Install[] {
  const piped = invocation.upstream.filter(([name]) => DOWNLOADERS.has(name ?? "")).flat();
  const addresses = [...piped, ...addressesIn(invocation.args)].filter((word) => /^https?:\/\/\S+$/.test(word));
  if (addresses.length === 0) return [refused("a downloaded script", "the address of the script cannot be read")];
  return [...new Set(addresses)].map((url) => ({ kind: "script", from: { kind: "address", url } }));
}

const isUnplaced = ({ cwd, alsoIn }: Invocation) => cwd === undefined || alsoIn.length > 0;

const isRelative = (text: string) => !isAbsolute(text) && !text.startsWith("~/");

export function file(word: Word | undefined, invocation: Invocation, folder: string): Install[] {
  if (!word) return [];
  if (word.isDynamic) return [refused("a script", "the script is named only when the command runs")];
  if (isUnplaced(invocation) && isRelative(word.text)) return [refused(word.text, WHICH_FOLDER)];
  const path = pathOf(word.text, folder);
  if (invocation.fetched.has(path)) {
    return [refused(word.text, NOT_THERE)];
  }
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return [refused(word.text, NOT_THERE)];
  if (namesPrivate(path) || namesPrivate(followed(path))) {
    return [refused(word.text, "it can hold secrets, so it is not sent to a model")];
  }
  return [{ kind: "script", from: { kind: "file", path, cwd: folder } }];
}

function substituted({ program, args, line }: Invocation): Word[] {
  const head = line.at(-args.length - 1);
  if (head && addressesIn([head]).length > 0) return [head];
  if (SHELLS.test(program) || program === "eval") return args;
  if (!RUNS_CODE.test(program)) return [];
  const code = args.find((word) => !word.text.startsWith("-") && word.text !== "run");
  return code ? [code] : [];
}

const VALUED_BY_SHELL = /^([-+][a-zA-Z]*[oO]|--rcfile|--init-file)$/;

function shellWords(args: Word[]) {
  const flags: string[] = [];
  let at = 0;
  for (; /^[-+]/.test(args[at]?.text ?? ""); at++) {
    const { text } = args[at]!;
    if (text === "--") {
      at++;
      break;
    }
    flags.push(text);
    if (VALUED_BY_SHELL.test(text)) at++;
  }
  const isFromInput = flags.some((flag) => /^-[a-z]*s[a-z]*$/.test(flag));
  return { flags, operand: isFromInput ? undefined : args[at] };
}

const isAstray = (head: Word, invocation: Invocation) =>
  isUnplaced(invocation) && isRelative(head.text) && !head.text.includes("node_modules/");

function sourcesIn(invocation: Invocation, folder: string): Install[] {
  const { program, args, line, reads, upstream } = invocation;
  const head = line.at(-args.length - 1);
  if (head?.text.includes("/") && head.inner.length === 0) {
    if (isAstray(head, invocation)) return file(head, invocation, folder);
    const path = pathOf(head.text, folder);
    if (invocation.fetched.has(path)) return file(head, invocation, folder);
    if (isShellScript(path)) return file(head, invocation, folder);
  }
  if (remoteScript(invocation) && upstream.some(([name]) => DOWNLOADERS.has(name ?? "")))
    return fromAddress(invocation);
  const run = substituted(invocation);
  if (addressesIn(run).length > 0) return fromAddress({ ...invocation, args: run });
  if (!SHELLS.test(program)) return [];
  const { flags, operand } = shellWords(args);
  if (flags.some((flag) => /^-[a-z]*[cn][a-z]*$/.test(flag))) return [];
  if (operand) return file(operand, invocation, folder);
  if (reads[0]) return file(reads[0], invocation, folder);
  const [name, ...piped] = upstream.at(-1) ?? [];
  if (name !== "cat") return [];
  return piped
    .filter((word) => !word.startsWith("-"))
    .flatMap((text) => file({ text, isDynamic: false, isPattern: false, inner: [] }, invocation, folder));
}

function isMissingProgram({ args, line }: Invocation, folder: string) {
  const head = line.at(-args.length - 1);
  return !!head?.text.includes("/") && !head.isDynamic && !existsSync(pathOf(head.text, folder));
}

const SCRIPT_NAME = /\.(sh|bash|zsh|fish)$/;

function madeHere({ program, args, line }: Invocation, folder: string, isMaking: boolean): Install[] {
  const head = line.at(-args.length - 1);
  if (!head?.text.includes("/") || head.isDynamic || head.text.includes("node_modules/")) return [];
  if (existsSync(pathOf(head.text, folder)) || !(isMaking || SCRIPT_NAME.test(program))) return [];
  return [refused(head.text, NOT_THERE)];
}

type Around = { isDownloading?: boolean; isMaking?: boolean };

export function scriptInstalls(invocation: Invocation, folder: string, around: Around = {}): Install[] {
  const { isDownloading = false, isMaking = false } = around;
  const found = sourcesIn(invocation, folder);
  if (found.length > 0) return found;
  const isUnsourced = remoteScript(invocation) || (isDownloading && isMissingProgram(invocation, folder));
  if (!isUnsourced) return madeHere(invocation, folder, isMaking);
  return [refused(invocation.program, "it runs something that was downloaded, and that cannot be checked first")];
}
