import type { Context } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { type QuestionDesk, REPLY_WAKES, replyTo } from "~/agent/questions/desk.ts";
import type { Machines } from "~/agent/machines/open-machines.ts";
import { clean } from "~/console/rendering/clean.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import { type Machine, machineName, type MachineStore, productionMark, type ProductionMark } from "~/machines/store.ts";
import type { Asked, Choice, Reply } from "~/support/question.ts";

export type Managing = {
  desk: QuestionDesk;
  person: boolean;
  store: MachineStore;
  machines: Machines;
  isOffered: boolean;
};

export const MARK_WORDS = {
  normal: "none",
  production: "production",
  auto: "production auto",
} satisfies Record<ProductionMark, string>;

export const WEAKENS = "plain ssh and scp to the old name or server may no longer count as production";

export const answered = (text: string, details: Record<string, string> = {}) => ({
  output: [{ type: "text" as const, text }],
  details,
});

export const titled = (...parts: string[]) => ({
  title: [...new Set(parts)].map((part) => flatten(clean(part))).join(" · "),
});

export const shownFolder = (folder: string | undefined) => folder ?? "home folder";

export function machineRows(machine: Machine) {
  return [
    { label: "Host", value: machine.host },
    { label: "Name", value: machineName(machine) },
    { label: "Folder", value: shownFolder(machine.folder) },
    { label: "Mark", value: MARK_WORDS[productionMark(machine)] },
  ];
}

type Form = { question: string; choices: Choice[]; rows: { label: string; value: string }[]; production?: boolean };

export function formOf({ question, choices, rows, production }: Form): Asked {
  return { kind: "choice", question, choices, several: false, form: rows, ...(production ? { production } : {}) };
}

export type Confirmed = { kind: "chosen"; label: string } | { kind: "declined" } | { kind: "corrected"; words: string };

export function confirmed(reply: Reply, nobody: string): Confirmed {
  switch (reply.kind) {
    case "chosen": {
      if (reply.other) return { kind: "corrected", words: reply.other };
      const [label] = reply.labels;
      return label === undefined ? { kind: "declined" } : { kind: "chosen", label };
    }
    case "dismissed":
    case "once":
    case "always":
    case "everywhere":
    case "refused":
    case "goOn":
      return { kind: "declined" };
    case "nobody":
      throw new Error(nobody);
  }
}

type Confirming = { desk: QuestionDesk; person: boolean; api: ToolExecutionApi; context: Context };

type Asking = Confirming & { nobody: string; form: () => Promise<Asked> };

export async function confirmation({ desk, person, api, context, nobody, form }: Asking) {
  const reply = await replyTo(api, context);
  if (reply) return confirmed(reply, nobody);
  if (!person) throw new Error(nobody);
  await desk.ask(api.taskId, await form(), context);
  return { kind: "waiting" as const, park: { kind: "sleep" as const, signals: REPLY_WAKES } };
}

type Agreeing = Asking & { yes: string; declined: string; unchanged: string };

export async function agreement({ yes, declined, unchanged, ...asking }: Agreeing) {
  const decision = await confirmation(asking);
  const done = <Result>(result: Result) => ({ kind: "done" as const, result });
  switch (decision.kind) {
    case "waiting":
      return done(decision.park);
    case "chosen":
      return decision.label === yes ? { kind: "agreed" as const } : done(answered(declined));
    case "declined":
      return done(answered(declined));
    case "corrected":
      return done(answered(`${unchanged} The user wrote: ${decision.words}`));
    default:
      return decision satisfies never;
  }
}
