import type { AgentProgress } from "~/console/components/agent-progress.ts";
import type { Output } from "~/console/components/command-output.ts";
import type { ActivityStatus } from "~/console/components/activity.ts";
import type { SearchRoute, ToolCall } from "~/console/components/tool-group.ts";

export type Report = {
  intro: (text: string) => void;
  sent: (text: string) => void;
  measurements: (text: string) => void;
  changes: (card: string) => void;
  aside: (text: string) => void;
  print: (text: string) => void;
  note: (text: string) => void;
  verbatim: (text: string) => void;
  warn: (text: string) => void;
  fail: (text: string) => void;
  tool: (call: ToolCall) => void;
  toolOutput: (id: string, output: Output) => void;
  toolProgress: (id: string, progress: AgentProgress) => void;
  toolSearch: (id: string, route: SearchRoute) => void;
  working: (status: ActivityStatus) => void;
};
