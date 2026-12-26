import { valuedBy } from "~/agent/risk/flags.ts";
import type { Word } from "~/agent/risk/shell.ts";

export const logsIn = (program: string) => program === "ssh" || program === "autossh";

function takesNext(flag: string, valued: ReadonlySet<string>) {
  if (flag.startsWith("--")) return valued.has(flag);
  const letters = [...flag.slice(1)];
  return letters.findIndex((letter) => valued.has(`-${letter}`)) === letters.length - 1;
}

function pastOptions(args: Word[], from: number, valued: ReadonlySet<string>) {
  let at = from;
  while (args[at]?.text.startsWith("-") && args[at]!.text !== "--") at += takesNext(args[at]!.text, valued) ? 2 : 1;
  return args[at]?.text === "--" ? at + 1 : at;
}

export function sshCall(program: string, args: Word[]) {
  const valued = valuedBy(program);
  const at = pastOptions(args, 0, valued);
  const commandAt = pastOptions(args, at + 1, valued);
  return {
    host: args[at],
    before: args.slice(0, at + 1),
    options: args.slice(0, commandAt),
    command: args.slice(commandAt),
  };
}

export const hostNamesIn = (args: Word[]) =>
  args.flatMap((word) => /^(?:-[A-Za-z]*o)?HostName(?:\s*=\s*|\s+)(\S+)$/i.exec(word.text)?.[1] ?? []);

export function portIn(program: string, args: Word[]) {
  const flag = program === "scp" || program === "sftp" ? "-P" : "-p";
  for (const [at, { text }] of args.entries()) {
    const next = args[at + 1]?.text ?? "";
    const joined = new RegExp(`^-[A-Za-z]*?${flag[1]}(\\d+)$`).exec(text)?.[1];
    if (joined) return joined;
    if (new RegExp(`^-[46AaCfGgKkMNnqsTtVvXxYy]*${flag[1]}$`).test(text) && /^\d+$/.test(next)) return next;
    const option = /^(?:-o)?Port[= ](\d+)$/i.exec(text)?.[1];
    if (option) return option;
  }
  return undefined;
}

export function operandsOf(program: string, args: Word[]) {
  const valued = valuedBy(program);
  return args.filter(
    (word, at) =>
      !word.text.startsWith("-") && !(args[at - 1]?.text.startsWith("-") && takesNext(args[at - 1]!.text, valued)),
  );
}
