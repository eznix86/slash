import { withStep } from "~/agent/next-step.ts";
import type { CompactionOutcome } from "~/agent/compaction-outcome.ts";
import { formatCompaction } from "~/console/measurements.ts";
import type { Terminal } from "~/console/terminal.ts";

export function showCompaction(terminal: Terminal, outcome: CompactionOutcome) {
  switch (outcome.kind) {
    case "compacted":
      return terminal.note(formatCompaction({ ...outcome, isIdle: outcome.reason === "idle" }));
    case "nothing":
      return terminal.note("Nothing to compact yet");
    case "stopped":
      return terminal.note("Compaction stopped, the conversation is unchanged");
    case "failed":
      return terminal.fail(`Compaction failed: ${withStep(outcome.reason)}`);
    case "notDue":
    case "stale":
    case "replaced":
      return;
    default:
      return outcome satisfies never;
  }
}
