import type { Finding } from "~/agent/risk/finding.ts";
import { brokenReading } from "~/agent/risk/rules.ts";
import { type Invocation, readInvocations } from "~/agent/risk/invocations.ts";
import { START_FOLDER } from "~/agent/risk/place.ts";

const ESCAPE_IN_QUOTES = /\$'[^']*\\/;
const FROM_STDIN = /^(-|\/dev\/stdin|\/dev\/fd\/0|\/proc\/self\/fd\/0)$/;

const INLINE_CODE: [programs: RegExp, flag: RegExp | undefined][] = [
  [/^(sh|bash|zsh|dash|ksh|fish)$/, /^-[a-zA-Z]*c/],
  [/^python[\d.]*$/, /^-[a-zA-Z]*[cm]/],
  [/^(perl|ruby)$/, /^-[a-zA-Z0-9]*[eE]/],
  [/^(node|bun|deno)$/, /^(-e|-p|--eval|--print)/],
  [/^php$/, /^-r$/],
  [/^(source|\.)$/, undefined],
];

function runsWhatItIsFed({ program, args, isFed }: Invocation) {
  const interpreter = INLINE_CODE.find(([programs]) => programs.test(program));
  if (!interpreter) return false;
  const [, inline] = interpreter;
  if (inline && args.some((word) => inline.test(word.text))) return false;
  return isFed || args.some((word) => FROM_STDIN.test(word.text));
}

const isMadeAtRunTime = ({ line, args }: Invocation) => line.at(-args.length - 1)?.isDynamic === true;

function hiddenCause(command: string) {
  const { invocations, unreadable } = readInvocations(command, START_FOLDER, { onMachine: true });
  if (unreadable !== undefined) return unreadable;
  if (ESCAPE_IN_QUOTES.test(command)) return "a word is written with escape codes";
  if (invocations.some(isMadeAtRunTime)) return "a program name is made while it runs";
  if (invocations.some(runsWhatItIsFed)) return "a program runs what it is fed";
  return undefined;
}

export function hiddenFindings(command: string): Finding[] {
  try {
    const cause = hiddenCause(command);
    return cause === undefined ? [] : [{ rule: "unreadable", says: `cannot be read for sure (${cause})` }];
  } catch {
    return [brokenReading()];
  }
}
