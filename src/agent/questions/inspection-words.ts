import { basename } from "node:path";
import { shortModelName } from "~/console/rendering/model-name.ts";
import type { Finding, Inspection } from "~/inspect/types.ts";

const SHOWN_FINDINGS = 3;

const NO_REPORTS = "Known reports were not checked.";

export const CAN_DIFFER = "A yes downloads it again, and the server can send something else.";

const NOT_ANOTHER_WAY = "Do not install or run it in another way.";

export type Noun = "package" | "script";

export type Inspecting = { done: number; total: number; noun: Noun };

const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

export function inspectingWord(running: Inspecting[]) {
  if (running.length === 0) return undefined;
  const total = running.reduce((sum, one) => sum + one.total, 0);
  const noun = running.every((one) => one.noun === "script") ? "script" : "package";
  return `Inspecting ${counted(total, noun)}`;
}

export const named = (name: string) => name.replace(/(?<=.)@(?=[^@]*$)/, " ");

const described = ({ name, finding, file }: Finding) => {
  const where = file && basename(file) !== basename(name) ? ` (${file})` : "";
  return `${named(name)}: ${finding}${where}`;
};

export const cannotInspect = (tool: string) => `slash cannot inspect what ${tool} installs.`;

export function reasonOf(findings: Finding[], notes: readonly string[]) {
  const lines = findings.map(described);
  const shown = [...lines.slice(0, SHOWN_FINDINGS), ...notes].join("\n");
  const rest = lines.slice(SHOWN_FINDINGS).join("\n");
  return { reason: shown, ...(rest ? { more: rest } : {}) };
}

export const toldAgent = (findings: Finding[]) =>
  `slash inspected it first. ${findings.map(described).join("; ")}. ${NOT_ANOTHER_WAY}`;

export const afterInstall = (findings: Finding[]) =>
  `slash inspected what was installed. Not found safe: ${findings.map(described).join("; ")}. Do not run it: tell the user.`;

export function rowOf(inspection: Extract<Inspection, { count: number }>, noun: Noun) {
  const { count, fresh, readNow, by, isReportMissing } = inspection;
  if (fresh === 0) return undefined;
  const read = by && readNow > 0 ? [`${readNow} read by ${shortModelName(by)}`] : [];
  const missing = isReportMissing ? ["known reports not checked"] : [];
  return [`Inspected ${counted(count, noun)}`, ...read, ...missing].join(" · ");
}

export const reportNotes = (isReportMissing: boolean) => (isReportMissing ? [NO_REPORTS] : []);
