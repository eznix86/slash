import { defineDoc } from "@earendil-works/pi-durable";
import type { Kind } from "~/agent/subagents/kinds.ts";

export const SubagentCard = defineDoc<{ kind: Kind; title: string; startedAt: number }>({
  kind: "slash.subagent-card",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ kind: "explore", title: "", startedAt: 0 }),
  checkpointWhen: () => true,
});
