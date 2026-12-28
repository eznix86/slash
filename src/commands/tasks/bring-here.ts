import type { App } from "~/app.ts";
import type { TaskChoice } from "~/commands/tasks/task-visit.ts";
import { hostAddress } from "~/sessions/host-address.ts";
import { isSessionRunning } from "~/sessions/session-lock.ts";
import { askHost } from "~/tasks/protocol.ts";
import type { TaskRecord } from "~/tasks/record.ts";
import { openTaskStore } from "~/tasks/store.ts";

const MOVE_WAIT_MS = 15_000;

export type Brought = { kind: "free"; draft?: string } | { kind: "task"; record: TaskRecord } | { kind: "held" };

const leftOver = (session: string): Brought => ({ kind: isSessionRunning(session) ? "held" : "free" });

export async function answersFromHost(app: App, session: string) {
  const socket = hostAddress(session);
  if (socket === undefined) return false;
  try {
    await askHost(openTaskStore(app.home).socketPath(socket), { kind: "ping" });
    return true;
  } catch {
    return false;
  }
}

export async function bringHere(app: App, session: string, { takesDraft = false } = {}): Promise<Brought> {
  const socket = hostAddress(session);
  if (!isSessionRunning(session) || socket === undefined) return leftOver(session);
  const store = openTaskStore(app.home);
  try {
    const move = { kind: "move", takesDraft } as const;
    const { task, draft } = await askHost(store.socketPath(socket), move, MOVE_WAIT_MS);
    const record = task === undefined ? undefined : store.read(task);
    if (record) return { kind: "task", record };
    const left = leftOver(session);
    return left.kind === "free" ? { ...left, draft } : left;
  } catch {
    return leftOver(session);
  }
}

export async function broughtTask(app: App, choice: TaskChoice): Promise<TaskChoice> {
  const endOf = () => openTaskStore(app.home).read(choice.record.id)?.end;
  const wasLive = endOf() === undefined;
  const brought = await bringHere(app, choice.record.session);
  if (brought.kind === "task") return { kind: "open", record: brought.record };
  const endedHere = wasLive && endOf() !== undefined;
  return endedHere ? { kind: "continue", record: choice.record } : choice;
}
