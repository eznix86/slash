import { isInProduction } from "~/agent/risk/machines.ts";
import { actionIn, type Arguments } from "~/agent/terminals/action.ts";
import type { Front } from "~/agent/terminals/foreground.ts";
import { type ShellLine, typedInto, UNKNOWN_LINE } from "~/agent/terminals/shell-lines.ts";
import type { Terminals } from "~/agent/terminals/terminals.ts";
import type { Checked, Where } from "~/agent/terminals/typing.ts";
import type { ProductionReach } from "~/machines/production.ts";

export type Typed = {
  id: string;
  lines: ShellLine[];
  where: Where;
  touches: number | undefined;
  row: string;
  isEntered: boolean;
  leadsElsewhere: boolean;
};

export type ToApprove = { kind: "none" } | { kind: "open"; command: string } | ({ kind: "type" } & Typed);

const RANK = { program: 0, shell: 1, elsewhere: 2, production: 3 } satisfies Record<Where, number>;

export const furthest = (...places: Where[]) => places.reduce((one, other) => (RANK[other] > RANK[one] ? other : one));

export async function whereOf(front: Front, reach: ProductionReach): Promise<Where> {
  if (front.kind === "program") return "program";
  if (await isInProduction(front.running, reach)) return "production";
  return front.kind === "elsewhere" ? "elsewhere" : "shell";
}

export function checkedAs(touches: number, as: Where, reach: ProductionReach): Checked {
  return {
    touches,
    as,
    async movedTo(front) {
      const now = await whereOf(front, reach);
      return RANK[now] > RANK[as] ? now : undefined;
    },
  };
}

async function typed(
  { id, lines, keys }: { id: string; lines: string[]; keys: string[] },
  terminals: Terminals,
  reach: ProductionReach,
): Promise<Typed> {
  const session = terminals.find(id)?.session;
  const touches = session?.touches();
  const where = session ? await whereOf(await session.front(), reach) : "shell";
  const row = session?.screen.cursorLine().trim() || "(an empty row)";
  const { run, isEntered, after } = typedInto(session?.line() ?? UNKNOWN_LINE, lines, keys);
  const read = { id, where, touches, row, isEntered };
  if (where === "program") return { ...read, lines: [], leadsElsewhere: false };
  return { ...read, lines: run, leadsElsewhere: after.at.kind === "elsewhere" };
}

export async function toApprove(args: Arguments, terminals: Terminals, reach: ProductionReach): Promise<ToApprove> {
  const action = actionIn(args);
  switch (action.kind) {
    case "open":
      return action.command === undefined ? { kind: "none" } : { kind: "open", command: action.command };
    case "type":
      return { kind: "type", ...(await typed(action, terminals, reach)) };
    case "read":
    case "close":
      return { kind: "none" };
  }
}
