import { dollars } from "~/console/measurements.ts";
import { exposed } from "~/console/rendering/clean.ts";
import type { Question } from "~/support/question.ts";

export type Approval = Extract<Question, { kind: "approval" }>;
export type Choosing = Extract<Question, { kind: "choice" }>;
export type Cost = Extract<Question, { kind: "cost" }>;

export type AnswerKey = { key: string; does: string; tone?: "strong" | "yes" | "no" };

export const OTHER = "Something else";

export const QUIET_MS = 700;

const YES_ONCE: AnswerKey = { key: "y", does: "once", tone: "yes" };
const NO: AnswerKey = { key: "n", does: "no", tone: "no" };
const IN_THIS_SESSION: AnswerKey = { key: "a", does: "in this session" };
const EVERYWHERE: AnswerKey = { key: "g", does: "everywhere" };

const NOUNS = {
  Run: " command",
  Write: " file",
  Edit: " file",
  Read: " file",
  Search: " path",
  Allow: "",
  Install: "",
} satisfies Record<Approval["verb"], string>;

export const identityOf = (question: Question) => JSON.stringify(question);

export function titleOf({ verb, machine, host, terminal, isShort }: Approval) {
  const inside = terminal === undefined ? "" : ` in ${exposed(terminal)}`;
  const at = host === undefined ? "" : ` (${exposed(host)})`;
  const there = machine === undefined ? "" : ` on ${exposed(machine)}${at}`;
  return `${verb} this${inside || there ? `${inside}${there}` : isShort ? "" : NOUNS[verb]}?`;
}

export const commandLines = (subject: string) => subject.split("\n").map((line) => `  ${exposed(line)}`);

export const reasonLines = (reason: string) => reason.split("\n").map((line) => `  ${exposed(line)}`);

export function ruleLine({ covers, exact, lasting }: Approval) {
  if (covers === undefined || exact) return undefined;
  const who = lasting ? "a and g allow" : "a allows";
  return `${who}: ${exposed(covers)}`;
}

export function approvalKeys({ covers, lasting }: Approval): AnswerKey[] {
  if (covers === undefined) return [YES_ONCE, NO];
  return [YES_ONCE, IN_THIS_SESSION, ...(lasting ? [EVERYWHERE] : []), NO];
}

export const costTitle = ({ spent }: Cost) => `This answer has cost ${dollars(spent)}. Go on?`;

export function costKeys({ next }: Cost): AnswerKey[] {
  return [
    { ...YES_ONCE, does: `go on, up to ${dollars(next)}` },
    { ...NO, does: "stop" },
  ];
}
