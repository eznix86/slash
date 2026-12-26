import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { type Conversation, type Harness, recordUsage } from "@earendil-works/pi-durable";
import type { Machines } from "~/agent/machines/open-machines.ts";
import { approvals } from "~/agent/questions/approval.ts";
import { askTool } from "~/agent/questions/ask-tool.ts";
import { costLimit } from "~/agent/questions/cost-limit.ts";
import { createDesk } from "~/agent/questions/desk.ts";
import { judgeModel } from "~/agent/questions/judge-model.ts";
import type { ModelRequest } from "~/agent/subagents/model.ts";
import type { Terminals } from "~/agent/terminals/terminals.ts";

export type Guard = {
  person: boolean;
  asksBeforeRisky: () => Promise<boolean>;
  costLimit: () => Promise<number | undefined>;
  judgeWithinMs?: number;
  lookWithinMs?: number;
};

export type AskingOptions = {
  guard: Guard;
  folder: string;
  isGlobal: boolean;
  harness: () => Harness;
  root: () => Conversation;
  terminals: () => Terminals;
  isScheduledRun: (context: Context) => Promise<boolean>;
  machines: Machines;
  requested: ModelRequest | undefined;
};

export function createAsking(options: AskingOptions) {
  const { guard, folder, isGlobal, harness, root, isScheduledRun, terminals, machines } = options;
  const { person, asksBeforeRisky } = guard;
  const desk = createDesk({ harness, root });
  const rootId = () => root().id;
  const judge = judgeModel({
    requested: options.requested,
    withinMs: guard.judgeWithinMs,
    spent: (conversation, model, usage) =>
      harness().commit((tx) => recordUsage(tx, conversation, "models", model, usage), BACKGROUND_CONTEXT),
  });
  const approval = approvals({
    desk,
    folder,
    isGlobal,
    person,
    isOn: asksBeforeRisky,
    isScheduledRun,
    rootId,
    terminals,
    machines,
    judge,
    lookWithinMs: guard.lookWithinMs,
  });
  const limit = costLimit({ desk, person, limit: guard.costLimit, harness, rootId });

  return {
    desk,
    everywhere: [approval, limit],
    mainOnly: askTool({ desk, person }),
    async follow(context: Context) {
      await desk.follow(context);
      if (!person) await desk.dismissAll(context);
    },
  };
}
