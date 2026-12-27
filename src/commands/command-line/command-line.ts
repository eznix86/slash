import { CommanderError } from "commander";
import { type FirstWord, isFirstWord, wordNamed, wordTable } from "~/commands/command-line/words.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import type { SessionPick } from "~/sessions/choose-session.ts";
import type { PlaceKind } from "~/sessions/place.ts";
import type { Action } from "~/commands/command-line/action.ts";
import { type Flags, optionLength, optionsParser, readFlags } from "~/commands/command-line/options.ts";
import { shellAction, shellCommand } from "~/commands/command-line/shell-line.ts";
import { wordAction } from "~/commands/command-line/word-actions.ts";

type Input = { readPiped: () => Promise<string>; stdinIsTerminal: boolean };

export const HELP = `${optionsParser().helpInformation()}
Words. A first word can have a prompt after it. A word alone is the whole input.
${wordTable().join("\n")}
Options stand before the prompt.
Scripts change the list with todos add <text>, todos done <id> and todos remove <id>.
Scripts change a setting with settings <name> <value>. Without a value it prints the present one.
! <command> runs a shell command yourself and hands the result to the agent: ${COMMAND_NAME} ! bun test.
In a chat, or while the agent works, type !<command>.
/exit or /quit leaves a chat, as Esc does.
`;

export async function readAction(argv: string[], { readPiped, stdinIsTerminal }: Input): Promise<Action> {
  const { first, rest } = firstWords(argv);
  const place: PlaceKind = first.has("global") ? "global" : "folder";
  const asked = wordAction(rest, first, place);
  if (asked) return asked;

  let flags: Flags;
  try {
    flags = readFlags(rest);
  } catch (error) {
    if (!(error instanceof CommanderError)) throw error;
    return { kind: "misused", reason: reasonOf(error) };
  }
  if (flags.help) return { kind: "help" };
  if (flags.version) return { kind: "version" };
  if (flags.background || first.has("b")) {
    const isWordAlone = argv.length === 1 && first.has("b");
    return backgroundAction(flags, { first, place, isWordAlone, readPiped });
  }
  const session = pickedSession(flags, first);
  if (!session) return { kind: "misused", reason: "--session cannot be used with a new session" };

  if (flags.once && (flags.interactive || first.has("chat"))) {
    return { kind: "misused", reason: "--once cannot be used with a chat" };
  }

  const run = { place, session, requestedModel: flags.model };
  const shell = shellCommand(flags.words);
  if (shell) return shellAction(shell, run, flags.interactive || first.has("chat"));
  const words = flags.words.join(" ").trim();
  if (flags.interactive || first.has("chat")) return { kind: "chat", prompt: words || undefined, ...run };

  const prompt = [words, await readPiped()].filter(Boolean).join("\n\n");
  if (prompt) return { kind: "prompt", prompt, once: flags.once, ...run };
  if (flags.once) return { kind: "misused", reason: "--once needs a prompt" };
  if (flags.words.length > 0) return { kind: "misused" };
  if (first.has("new") || first.has("global")) return { kind: "chat", prompt: undefined, ...run };
  return stdinIsTerminal ? { kind: "help" } : { kind: "misused" };
}

function reasonOf({ code, message }: CommanderError) {
  const reason = message.replace(/^error: /, "");
  if (code !== "commander.unknownOption") return reason;
  const [unknown, suggestion] = reason.split("\n");
  const meant = suggestion ? ` ${suggestion.slice(1, -1)}` : "";
  return `${unknown}.${meant} See ${COMMAND_NAME} help.`;
}

type BackgroundFlag = {
  first: Set<FirstWord>;
  place: PlaceKind;
  isWordAlone: boolean;
  readPiped: () => Promise<string>;
};

async function backgroundAction(
  flags: Flags,
  { first, place, isWordAlone, readPiped }: BackgroundFlag,
): Promise<Action> {
  if (flags.interactive || first.has("chat")) return { kind: "misused", reason: "-b cannot be used with a chat" };
  if (flags.session !== undefined) return { kind: "misused", reason: "-b cannot be used with --session" };
  if (shellCommand(flags.words)) return { kind: "misused", reason: "-b cannot run a ! command" };
  const prompt = [flags.words.join(" ").trim(), await readPiped()].filter(Boolean).join("\n\n");
  if (prompt) return { kind: "background", prompt, place, requestedModel: flags.model };
  return isWordAlone ? { kind: "tasks" } : { kind: "misused", reason: "-b needs a prompt" };
}

function firstWords(argv: string[]) {
  const first = new Set<FirstWord>();
  const before: string[] = [];
  let at = 0;
  for (; at < argv.length; at++) {
    const text = argv[at]!;
    const name = wordNamed(text);
    if (isFirstWord(name)) {
      first.add(name);
      continue;
    }
    const taken = optionLength(text);
    if (taken === 0) break;
    before.push(...argv.slice(at, at + taken));
    at += taken - 1;
  }
  return { first, rest: [...before, ...argv.slice(at)] };
}

function pickedSession(flags: Flags, first: Set<FirstWord>): SessionPick | undefined {
  const isNew = flags.new || first.has("new");
  if (flags.session === undefined) return { kind: isNew ? "new" : "current" };
  return isNew ? undefined : { kind: "named", id: flags.session };
}
