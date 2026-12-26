import { basename } from "node:path";
import type { Invocation } from "~/agent/risk/invocations.ts";
import type { Word } from "~/agent/risk/shell.ts";
import { afterCluster, has, hasLetter, literal, operands, valueOf } from "~/agent/risk/words.ts";

type Written = Pick<Invocation, "program" | "args" | "outputs" | "overwritten">;

const REMOTE_PATH = /^[\w.@-]+:/;

function destination(args: Word[]) {
  const target = valueOf(args, "-t", "--target-directory");
  const plain = operands(args).filter((word) => !target.includes(word));
  if (target.length > 0) return { into: target[0]!, sources: plain };
  if (plain.length < 2) return undefined;
  return { into: plain.at(-1)!, sources: plain.slice(0, -1) };
}

export const copyOf = ({ program, args }: Written) =>
  program === "cp" || program === "mv" || program === "install" ? destination(args) : undefined;

function editedInPlace(args: Word[]) {
  if (!args.some((word) => /^(-[A-Za-z]*i|--in-place)/.test(word.text))) return [];
  const isScriptFlag = (word: Word | undefined) => /^(-[A-Za-z]*[eEf]|--expression|--file)$/.test(word?.text ?? "");
  const plain = operands(args).filter((word) => word.text !== "");
  if (!args.some(isScriptFlag)) return plain.slice(1);
  return plain.filter((word) => !isScriptFlag(args[args.indexOf(word) - 1]));
}

function downloadName(word: Word) {
  const path = word.text.replace(/[?#].*$/, "").replace(/\/+$/, "");
  return literal(basename(path.replace(/^\w+:\/\/[^/]*/, "")) || "index.html");
}

const savedAs = (args: Word[], letter: "o" | "O", long: string) => [
  ...valueOf(args, `-${letter}`, long),
  ...afterCluster(args, letter),
];

const joinedValue = (args: Word[], pattern: RegExp) =>
  args.flatMap((word) => {
    const value = pattern.exec(word.text)?.[1];
    return value ? [{ ...word, text: value }] : [];
  });

function inFolder(folder: Word | undefined, name: Word): Word {
  if (!folder || /^[/~$]/.test(name.text)) return name;
  return { ...name, text: `${folder.text}/${name.text}`, isDynamic: folder.isDynamic || name.isDynamic };
}

const someIn = (folder: Word = literal(".")) => ({ ...folder, text: `${folder.text}/*`, isPattern: true });

const addressed = (args: Word[]) => operands(args).filter((word) => /^(https?|ftp):\/\//.test(word.text));

const namesFromAddresses = (folder: Word | undefined, args: Word[]) =>
  addressed(args).map((address) => inFolder(folder ?? literal("."), downloadName(address)));

const isStream = (word: Word) => word.text === "-";

type Download = { folder: Word | undefined; named: Word[]; fromAddresses: Word[] | undefined };

function curlDownload(args: Word[]): Download {
  const folder = valueOf(args, "--output-dir")[0];
  const named = [...savedAs(args, "o", "--output"), ...joinedValue(args, /^-[sSLfkviqg#]*o(.+)$/)]
    .filter((word) => !isStream(word))
    .map((name) => inFolder(folder, name));
  const isRemoteNamed = has(args, "--remote-name", "--remote-name-all") || hasLetter(args, "O");
  return { folder, named, fromAddresses: isRemoteNamed ? namesFromAddresses(folder, args) : undefined };
}

function wgetDownload(args: Word[]): Download {
  const folder = [...valueOf(args, "-P", "--directory-prefix"), ...joinedValue(args, /^-P(.+)$/)][0];
  const named = [...savedAs(args, "O", "--output-document"), ...joinedValue(args, /^-[qnv]*O(.+)$/)];
  const isRemoteNamed = named.length === 0 && !has(args, "--spider");
  return {
    folder,
    named: named.filter((word) => !isStream(word)),
    fromAddresses: isRemoteNamed ? namesFromAddresses(folder, args) : undefined,
  };
}

export function downloadedBy({ program, args, outputs }: Written): Word[] {
  if (program !== "curl" && program !== "wget") return [];
  const { named, fromAddresses = [] } = program === "curl" ? curlDownload(args) : wgetDownload(args);
  return [...outputs, ...named, ...fromAddresses];
}

function savedByCurl(args: Word[]) {
  const { folder, named, fromAddresses } = curlDownload(args);
  if (!fromAddresses) return named;
  return [...named, ...(fromAddresses.length > 0 ? fromAddresses : [someIn(folder)])];
}

function savedByWget(args: Word[]) {
  const { folder, named, fromAddresses } = wgetDownload(args);
  return fromAddresses?.length ? [someIn(folder)] : named;
}

function writtenByTar(args: Word[]) {
  const modes = args.flatMap((word, at) =>
    /^-[A-Za-z]+$/.test(word.text) || (at === 0 && /^[A-Za-z]+$/.test(word.text)) ? [word.text] : [],
  );
  const isMode = (letters: RegExp, ...long: string[]) => has(args, ...long) || modes.some((mode) => letters.test(mode));
  if (isMode(/x/, "--extract", "--get")) {
    if (isMode(/O/, "--to-stdout")) return [];
    const folder = [...valueOf(args, "-C", "--directory"), ...joinedValue(args, /^-[xzjJvpkmoa]*C(.+)$/)][0];
    return [someIn(folder)];
  }
  if (!isMode(/[cru]/, "--create", "--append", "--update")) return [];
  const bundled = args.flatMap((word, at) => (modes.includes(word.text) && word.text.includes("f") ? [at] : []));
  const after = bundled.flatMap((at) => args[at + 1] ?? []);
  return [...valueOf(args, "--file"), ...after].filter((word) => !isStream(word));
}

function writtenByUnzip(args: Word[]) {
  if (args.some((word) => /^-[A-Za-z]*[lvtpzZc]/.test(word.text))) return [];
  return [someIn([...valueOf(args, "-d"), ...joinedValue(args, /^-d(.+)$/)][0])];
}

export function writtenTo(invocation: Written): Word[] {
  const { program, args, outputs } = invocation;
  const plain = operands(args);
  const copy = destination(args);
  const local = (word: Word) => !REMOTE_PATH.test(word.text);
  switch (program) {
    case "cp":
    case "ln":
    case "install":
    case "rsync":
      return [...outputs, ...(copy && local(copy.into) ? [copy.into] : [])];
    case "mv":
      return [...outputs, ...plain, ...valueOf(args, "-t", "--target-directory")];
    case "tee":
    case "mkdir":
    case "touch":
    case "truncate":
      return [...outputs, ...plain];
    case "chmod":
    case "chown":
    case "chgrp":
      return [...outputs, ...plain.slice(1)];
    case "sed":
    case "perl":
      return [...outputs, ...editedInPlace(args)];
    case "dd":
      return [
        ...outputs,
        ...args.flatMap((word) => (word.text.startsWith("of=") ? [{ ...word, text: word.text.slice(3) }] : [])),
      ];
    case "curl":
      return [...outputs, ...savedByCurl(args)];
    case "wget":
      return [...outputs, ...savedByWget(args)];
    case "tar":
      return [...outputs, ...writtenByTar(args)];
    case "unzip":
      return [...outputs, ...writtenByUnzip(args)];
    case "git":
      return [...outputs, ...(plain[0]?.text === "clone" && plain.length > 2 ? plain.slice(-1) : [])];
    default:
      return outputs;
  }
}

export function replacedBy(invocation: Written): Word[] {
  const { program, args, overwritten } = invocation;
  switch (program) {
    case "tee":
      return [...overwritten, ...(has(args, "--append") || hasLetter(args, "a") ? [] : operands(args))];
    case "truncate":
      return [...overwritten, ...operands(args)];
    case "dd":
    case "curl":
    case "wget":
      return [
        ...overwritten,
        ...writtenTo({ ...invocation, outputs: [], overwritten: [] }).filter((word) => !word.isPattern),
      ];
    default:
      return overwritten;
  }
}
