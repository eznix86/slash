import { COMMAND_NAME } from "~/config/name.ts";
import { shellQuoted } from "~/support/shell-quoted.ts";
import type { Action, RunOptions } from "~/commands/command-line/action.ts";

const SHELL_USE = `! needs a command: ${COMMAND_NAME} ! bun test. Quote a pipe: ${COMMAND_NAME} ! 'ls | wc -l'`;

export function shellCommand([start = "", ...rest]: string[]) {
  if (!start.startsWith("!")) return undefined;
  const words = start === "!" ? rest : [start.slice(1), ...rest];
  if (words.length <= 1) return { command: (words[0] ?? "").trim() };
  const hasPattern = words.some((word) => !/\s/.test(word) && /[*?]|\[.*\]/.test(word));
  return { command: words.map(quoted).join(" "), quotedLine: hasPattern ? quoted(words.join(" ")) : undefined };
}

export function shellAction(
  shell: NonNullable<ReturnType<typeof shellCommand>>,
  run: RunOptions,
  isChat?: boolean,
): Action {
  const { command } = shell;
  if (!command) return { kind: "misused", reason: SHELL_USE };
  if (!isChat) return { kind: "shell", ...shell, ...run };
  if (command.includes("\n")) return { kind: "misused", reason: "A ! command in a chat is one line" };
  return { kind: "chat", command, ...run };
}

function quoted(word: string) {
  return /^[\w@%+:,./-][\w@%+=:,./-]*$/.test(word) ? word : shellQuoted(word);
}
