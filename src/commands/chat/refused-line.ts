import { existsSync } from "node:fs";
import { chatSpellings, isOutsideChat, scriptFormIn, wordNamed } from "~/commands/command-line/words.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { allowedEdits, editsBetween } from "~/support/spelling.ts";

const SHORTEST = 3;

export type Refusal = { text: string; sendsAgain: boolean };

export function refusedLine(line: string): Refusal | undefined {
  const scripted = scriptFormIn(line);
  if (scripted) return refused(`Type /${scripted} alone in a chat.`);
  const [, word] = /^\/[ \t]*([^\s/]+)$/.exec(line.trim()) ?? [];
  if (!word) return undefined;
  const name = wordNamed(word);
  if (name) {
    const step = `Leave the chat with /exit, then run ${COMMAND_NAME} ${name}.`;
    return isOutsideChat(name) ? refused(step) : undefined;
  }
  if (word.length < SHORTEST || existsSync(`/${word}`)) return undefined;
  const meant = nearest(word.toLowerCase());
  if (!meant) return undefined;
  const text = `No command /${word}. Did you mean /${meant}? Enter again sends it as it is.`;
  return { text: clean(text), sendsAgain: true };
}

const refused = (text: string): Refusal => ({ text, sendsAgain: false });

function nearest(word: string) {
  const known = chatSpellings().filter(({ name, spelling }) => name !== "exit" && spelling.length >= SHORTEST);
  const starting = known.filter(({ spelling }) => spelling.startsWith(word));
  if (new Set(starting.map(({ name }) => name)).size === 1) return starting[0]!.spelling;
  const [closest] = known
    .map(({ spelling }) => ({ spelling, edits: editsBetween(word, spelling) }))
    .filter(({ spelling, edits }) => edits <= allowedEdits(word, spelling))
    .sort((one, other) => one.edits - other.edits);
  return closest?.spelling;
}
