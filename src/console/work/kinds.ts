export type WorkKind = "agent" | "command" | "terminal" | "task" | "schedule";

export const WORK_WORDS = {
  agent: { heading: "Agents", noun: "agent" },
  command: { heading: "Commands", noun: "command" },
  terminal: { heading: "Terminals", noun: "terminal" },
  schedule: { heading: "Schedules" },
  task: { heading: "Tasks", noun: "task" },
} satisfies Record<WorkKind, { heading: string; noun?: string }>;

export type WorkCounts = Partial<Record<WorkKind, number>> & { waiting?: number };
