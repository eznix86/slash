import type { CompactionSize } from "~/agent/context-size.ts";
import { isRecord, isOptionalNumber } from "~/support/guards.ts";

export type CompactionRequest = { kind: "asked"; instructions?: string } | { kind: "idle" };

export type CompactionOutcome =
  | ({ kind: "compacted"; reason: CompactionRequest["kind"] } & CompactionSize)
  | { kind: "nothing" }
  | { kind: "stopped" }
  | { kind: "notDue" }
  | { kind: "stale" }
  | { kind: "replaced" }
  | { kind: "failed"; reason: string };

export function isUnsaid({ kind }: CompactionOutcome) {
  return kind === "notDue" || kind === "stale" || kind === "replaced";
}

export function isCompactionRequest(value: unknown): value is CompactionRequest {
  if (!isRecord(value)) return false;
  if (value.kind === "idle") return true;
  return value.kind === "asked" && (value.instructions === undefined || typeof value.instructions === "string");
}

export function isCompactionSize(value: unknown): value is CompactionSize {
  return isRecord(value) && [value.before, value.after, value.cost].every(isOptionalNumber);
}

export function isCompactionOutcome(value: unknown): value is CompactionOutcome {
  if (!isRecord(value)) return false;
  if (value.kind === "failed") return typeof value.reason === "string";
  if (value.kind === "compacted") {
    const isReason = value.reason === "asked" || value.reason === "idle";
    return isReason && isCompactionSize(value);
  }
  return ["nothing", "stopped", "notDue", "stale", "replaced"].includes(value.kind as string);
}
