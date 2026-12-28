import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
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

function pathOf(word: string, folder: string) {
  return word.startsWith("~/") ? resolve(homedir(), word.slice(2)) : resolve(folder, word);
}

function isShellScript(path: string) {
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

function file(word: Word | undefined, invocation: Invocation, folder: string): Install[] {
  if (!word) return [];
  if (word.isDynamic) return [refused("a script", "the script is named only when the command runs")];
  const path = pathOf(word.text, folder);
  if (invocation.fetched.has(path)) {
    return [refused(word.text, "the same command downloads the script, so it cannot be checked first")];
  }
  if (!statSync(path, { throwIfNoEntry: false })?.isFile())
    return [refused(word.text, "the script is not there to check")];
  if (namesPrivate(path) || namesPrivate(followed(path))) {
    return [refused(word.text, "it can hold secrets, so it is not sent to a model")];
  }
  return [{ kind: "script", from: { kind: "file", path } }];
}

function substituted({ program, args, line }: Invocation): Word[] {
  const head = line.at(-args.length - 1);
  if (head && addressesIn([head]).length > 0) return [head];
  if (SHELLS.test(program) || program === "eval") return args;
  if (!RUNS_CODE.test(program)) return [];
  const code = args.find((word) => !word.text.startsWith("-") && word.text !== "run");
  return code ? [code] : [];
}

function sourcesIn(invocation: Invocation, folder: string): Install[] {
  const { program, args, line, reads, upstream } = invocation;
  const head = line.at(-args.length - 1);
  if (head?.text.includes("/") && head.inner.length === 0) {
    const path = pathOf(head.text, folder);
    if (invocation.fetched.has(path)) return file(head, invocation, folder);
    if (isShellScript(path)) return file(head, invocation, folder);
  }
  if (remoteScript(invocation) && upstream.some(([name]) => DOWNLOADERS.has(name ?? "")))
    return fromAddress(invocation);
  const run = substituted(invocation);
  if (addressesIn(run).length > 0) return fromAddress({ ...invocation, args: run });
  if (!SHELLS.test(program) || args.some((word) => /^-[a-z]*[cn][a-z]*$/.test(word.text))) return [];
  const operand = args.find((word) => !word.text.startsWith("-"));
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

export function scriptInstalls(invocation: Invocation, folder: string, { isDownloading = false } = {}): Install[] {
  const found = sourcesIn(invocation, folder);
  if (found.length > 0) return found;
  const isUnsourced = remoteScript(invocation) || (isDownloading && isMissingProgram(invocation, folder));
  if (!isUnsourced) return [];
  return [refused(invocation.program, "it runs something that was downloaded, and that cannot be checked first")];
}
