import type { Queued } from "~/console/steering.ts";
import type { AgentProgress } from "~/console/components/agent-progress.ts";
import type { Output } from "~/console/components/command-output.ts";
import type { ActivityStatus } from "~/console/components/activity.ts";
import { ranCall, type SearchRoute, type ToolCall } from "~/console/components/tool-group.ts";
import { clean } from "~/console/rendering/clean.ts";
import { oneLine } from "~/console/rendering/one-line.ts";
import type { Report } from "~/console/report.ts";
import { withShortActivity, withShortPath } from "~/console/tool-paths.ts";
import type { Ran } from "~/support/user-command.ts";

export function reportedSurface(report: Report, beforeText: () => void) {
  return {
    intro: (text: string) => report.intro(clean(text)),
    warn: (text: string) => report.warn(oneLine(clean(text))),
    showSent(text: string) {
      beforeText();
      report.sent(clean(text));
    },
    showNotice(lines: string[]) {
      beforeText();
      report.aside(clean(lines.join("\n")));
    },
    showQueued: (_messages: Queued[]) => {},
    replayRan: (ran: Ran) => report.tool(ranCall(ran)),
    tool: (call: ToolCall) => report.tool(withShortPath(call)),
    toolProgress: (id: string, progress: AgentProgress) => report.toolProgress(id, withShortActivity(progress)),
    toolSearch: (id: string, route: SearchRoute) => report.toolSearch(id, route),
    toolOutput: (id: string, output: Output) => report.toolOutput(id, output),
    working: (status: ActivityStatus) => report.working(status),
  };
}
