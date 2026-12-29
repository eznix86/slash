import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { recordUsage } from "@earendil-works/pi-durable";
import type { OwnLimits } from "~/agent/own-limits.ts";
import type { Network } from "~/agent/web/network.ts";
import type { Machines } from "~/agent/machines/open-machines.ts";
import { approvals } from "~/agent/questions/approval.ts";
import { askTool } from "~/agent/questions/ask-tool.ts";
import { costLimit } from "~/agent/questions/cost-limit.ts";
import { createInspections, type InspectGuard, type NoteUnrun } from "~/agent/questions/inspections.ts";
import { createDesk } from "~/agent/questions/desk.ts";
import { createJudge } from "~/agent/questions/judge-model.ts";
import type { ModelRequest } from "~/agent/subagents/model.ts";
import type { AllowedList } from "~/config/allowed.ts";
import type { JudgeChoice } from "~/models/judge-models.ts";
import type { Terminals } from "~/agent/terminals/terminals.ts";
import type { SandboxMode } from "~/sandbox/types.ts";
import type { Live } from "~/agent/live.ts";

export type Guard = {
  sandbox?: {
    mode: () => Promise<SandboxMode>;
    isByDefault?: () => Promise<boolean>;
    slashHome: string;
  };
  person: boolean;
  asksBeforeRisky: () => Promise<boolean>;
  costLimit: () => Promise<number | undefined>;
  judgeWithinMs?: number;
  judging?: () => Promise<JudgeChoice>;
  allowed?: AllowedList;
  lookWithinMs?: number;
  inspect?: InspectGuard;
};

export type AskingOptions = Live & {
  guard: Guard;
  folder: string;
  isGlobal: boolean;
  terminals: () => Terminals;
  isScheduledRun: (context: Context) => Promise<boolean>;
  isConfined?: () => Promise<boolean>;
  limits?: OwnLimits;
  network?: Network;
  machines: Machines;
  requested: ModelRequest | undefined;
  isJob?: boolean;
  isWatched?: () => boolean;
  noteUnrun?: NoteUnrun;
  approve?: (command: string, hosts: string[]) => void;
  warn: (message: string) => void;
};

export function createAsking(options: AskingOptions) {
  const { guard, folder, isGlobal, harness, root, isScheduledRun, terminals, machines } = options;
  const { person, asksBeforeRisky } = guard;
  const desk = createDesk({ harness, root }, guard.allowed);
  const rootId = () => root().id;
  const judge = createJudge({
    requested: options.requested,
    chosen: guard.judging,
    withinMs: guard.judgeWithinMs,
    spent: (conversation, model, usage) =>
      harness().commit((tx) => recordUsage(tx, conversation, "models", model, usage), BACKGROUND_CONTEXT),
  });
  const inspections = createInspections({
    guard: guard.inspect,
    harness,
    warn: options.warn,
    limits: options.limits,
    noteUnrun: options.noteUnrun,
    network: options.network,
    granted: async (context) => [...(await desk.everywhere()).keys, ...(await desk.granted(context))],
  });
  const approval = approvals({
    inspections,
    isJob: options.isJob,
    isWatched: options.isWatched,
    desk,
    folder,
    isGlobal,
    person,
    isOn: asksBeforeRisky,
    isConfined: options.isConfined,
    isUnbound: options.limits?.isUnbound,
    isScheduledRun,
    rootId,
    terminals,
    machines,
    judge,
    approve: options.approve,
    lookWithinMs: guard.lookWithinMs,
  });
  const limit = costLimit({ desk, person, limit: guard.costLimit, harness, rootId });

  return {
    desk,
    inspections,
    everywhere: [approval, limit],
    mainOnly: askTool({ desk, person }),
    async follow(context: Context) {
      await desk.follow(context);
      if (!person) await desk.dismissAll(context);
    },
  };
}
