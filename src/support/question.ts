import { isNumber, isOptionalText, isRecord, isText } from "~/support/guards.ts";

export type Choice = { label: string; explanation: string };

export type FormRow = { label: string; value: string };

export type Asked = { by?: string } & (
  | {
      kind: "approval";
      verb: "Run" | "Write" | "Edit" | "Read" | "Search" | "Allow" | "Install";
      machine?: string;
      host?: string;
      reason: string;
      subject: string;
      terminal?: string;
      covers?: string;
      exact?: boolean;
      production?: boolean;
      lasting?: boolean;
      folder?: string;
      isShort?: boolean;
      mark?: "unsafe";
      more?: string;
    }
  | {
      kind: "choice";
      question: string;
      choices: Choice[];
      several: boolean;
      form?: FormRow[];
      production?: boolean;
    }
  | { kind: "cost"; spent: number; limit: number; next: number }
);

export type Question = Asked & { id: number };

export type Reply =
  | { kind: "once" }
  | { kind: "always" }
  | { kind: "everywhere" }
  | { kind: "refused"; reason?: string }
  | { kind: "chosen"; labels: string[]; other?: string }
  | { kind: "dismissed" }
  | { kind: "goOn" }
  | { kind: "nobody" };

const isChoice = (value: unknown) => isRecord(value) && isText(value.label) && isText(value.explanation);

const isFormRow = (value: unknown) => isRecord(value) && isText(value.label) && isText(value.value);

const isOptionalForm = (value: unknown) => value === undefined || (Array.isArray(value) && value.every(isFormRow));

const isOptionalFlag = (value: unknown) => value === undefined || typeof value === "boolean";

const ASKED = {
  approval: ({ verb, reason, subject, ...rest }) =>
    [verb, reason, subject].every(isText) &&
    [rest.machine, rest.host, rest.terminal, rest.covers, rest.folder, rest.mark, rest.more].every(isOptionalText) &&
    [rest.lasting, rest.exact, rest.production, rest.isShort].every(isOptionalFlag),
  choice: ({ question, choices, several, form, production }) =>
    isText(question) &&
    Array.isArray(choices) &&
    choices.every(isChoice) &&
    typeof several === "boolean" &&
    isOptionalFlag(production) &&
    isOptionalForm(form),
  cost: ({ spent, limit, next }) => [spent, limit, next].every(isNumber),
} satisfies Record<Asked["kind"], (value: Record<string, unknown>) => boolean>;

const REPLIES = {
  once: () => true,
  always: () => true,
  everywhere: () => true,
  refused: ({ reason }) => isOptionalText(reason),
  chosen: ({ labels, other }) => Array.isArray(labels) && labels.every(isText) && isOptionalText(other),
  dismissed: () => true,
  goOn: () => true,
  nobody: () => true,
} satisfies Record<Reply["kind"], (value: Record<string, unknown>) => boolean>;

function isOneOf<Kind extends string>(
  table: Record<Kind, (value: Record<string, unknown>) => boolean>,
  value: unknown,
): value is Record<string, unknown> {
  if (!isRecord(value) || !isText(value.kind) || !Object.hasOwn(table, value.kind)) return false;
  return table[value.kind as Kind](value);
}

export const isReply = (value: unknown): value is Reply => isOneOf(REPLIES, value);

export const isQuestions = (value: unknown): value is Question[] =>
  Array.isArray(value) && value.every((item) => isOneOf(ASKED, item) && isNumber(item.id) && isOptionalText(item.by));
