import { REPORT_CHARACTERS, REPORT_TOKENS } from "~/agent/subagents/report.ts";

export const KINDS = ["explore", "worker"] as const;

export type Kind = (typeof KINDS)[number];

const LIMIT =
  `Keep it under ${REPORT_TOKENS} tokens (about ${REPORT_CHARACTERS} characters): ` + "a longer report is cut.";

const ROLES = {
  explore: {
    work:
      "Use your tools to find out what the task asks. " +
      "You can only read and search: you cannot change files or run commands.",
    report: "what you found, with file paths and line numbers, and what you could not find out",
  },
  worker: {
    work:
      "Do the task and check your work. " +
      "Change only what the task needs: other agents may be working in the same folder at the same time.",
    report: "the files you changed, the checks you ran with their results, and what is still open",
  },
} satisfies Record<Kind, { work: string; report: string }>;

export function instructionsFor(kind: Kind, cwd: string | undefined) {
  const { work, report } = ROLES[kind];
  return [
    `You are a subagent of a coding agent, working in ${cwd}.`,
    "Your task is the first message. You do not see the conversation it comes from, and nobody answers questions.",
    work,
    "You cannot hand work to other agents and you have no todo list: where instruction files ask for either, skip that.",
    `Your last message is your report, and it is all that the caller gets. Make it short: ${report}.`,
    LIMIT,
  ].join(" ");
}
