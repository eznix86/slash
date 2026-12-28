import { type Delivery, isDelivery } from "~/jobs/delivery.ts";
import { isOptionalText, isRecord } from "~/support/guards.ts";

export type Outcome = { kind: "finished" } | { kind: "failed"; reason: string } | { kind: "stopped" };

export type TaskEnd = Outcome & { at: number; figures?: { cost?: number; blocked?: number; notRun?: number } };

export type Starter = { session: string; call: number };

export type TaskDetails = {
  session: string;
  folder: string;
  title: string;
  startedAt: number;
  socket: string;
  fromForeground?: boolean;
  startedBy?: Starter;
  copy?: string;
};

export type TaskRecord = TaskDetails & { id: number; announces?: boolean; end?: TaskEnd; delivery?: Delivery };

export const mayHoldChanges = ({ copy, delivery, end }: TaskRecord) =>
  copy !== undefined && (delivery?.copy !== undefined || end === undefined);

const SOCKET_NAME = /^[0-9a-f-]+\.sock$/;
const LONGEST_TITLE = 200;

export function titleOfPrompt(prompt: string) {
  const line = prompt.split("\n").find((line) => line.trim()) ?? "";
  return line.trim().slice(0, LONGEST_TITLE);
}

export function isTaskRecord(value: unknown): value is TaskRecord {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.session === "string" &&
    typeof value.folder === "string" &&
    typeof value.title === "string" &&
    typeof value.startedAt === "number" &&
    typeof value.socket === "string" &&
    SOCKET_NAME.test(value.socket) &&
    (value.startedBy === undefined || isStarter(value.startedBy)) &&
    (value.end === undefined || isEnd(value.end)) &&
    isOptionalText(value.copy) &&
    (value.delivery === undefined || isDelivery(value.delivery))
  );
}

export function isStarter(value: unknown): value is Starter {
  return isRecord(value) && typeof value.session === "string" && typeof value.call === "number";
}

function isEnd(value: unknown) {
  if (!isRecord(value) || typeof value.at !== "number") return false;
  if (value.figures !== undefined && !isFigures(value.figures)) return false;
  if (value.kind === "failed") return typeof value.reason === "string";
  return value.kind === "finished" || value.kind === "stopped";
}

function isFigures(value: unknown) {
  return isRecord(value) && Object.values(value).every((figure) => typeof figure === "number");
}
