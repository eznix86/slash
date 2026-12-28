export const AGENT_TOOL = "agent";

export type AgentActivity = { tool: string; target: string; isDone: boolean; by?: string; inspecting?: string };

export type AgentProgress =
  | { kind: "waiting" }
  | { kind: "background" }
  | { kind: "running"; steps: number; startedAt: number; activity?: AgentActivity }
  | { kind: "ended"; steps: number; seconds: number; reason?: string; usedWeb?: boolean };
