import type { Context } from "@earendil-works/chord/context";
import type { OptionValue } from "~/config/setting-table.ts";
import type { Reply } from "~/support/question.ts";

export type Access = "read" | "write";

export type Holder = { task: number; by?: string; left: AbortSignal };

export type Caller = { now: () => Holder; moveTo: (task: number, by: string) => void };

export function callerOf(task: number, by?: string): Caller {
  let leaving = new AbortController();
  let held: Holder = { task, ...(by === undefined ? {} : { by }), left: leaving.signal };
  return {
    now: () => held,
    moveTo(next, nextBy) {
      const before = leaving;
      leaving = new AbortController();
      held = { task: next, by: nextBy, left: leaving.signal };
      before.abort();
    },
  };
}

export const isYes = ({ kind }: Reply) => kind === "once" || kind === "always" || kind === "everywhere";

export type Target =
  { kind: "site"; value: string; isShared?: boolean } | { kind: Access; value: string; isFolder?: boolean };

export const grantKey = ({ kind, value }: Pick<Target, "kind" | "value">) => `sandbox ${kind} ${value}`;

export type Ask = (target: Target, holder: Holder, context: Context, ended: AbortSignal) => Promise<Reply>;

export type Grants = { sites: string[]; reads: string[]; writes: string[] };

export const GRANTS_OF = { site: "sites", read: "reads", write: "writes" } as const satisfies Record<
  Target["kind"],
  keyof Grants
>;

export type SandboxMode = OptionValue<"sandbox">;
