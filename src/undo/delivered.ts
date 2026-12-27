import { type Change, withLineCounts } from "~/undo/changes.ts";
import { isSameState } from "~/undo/file-state.ts";
import { type History, MOST_RUNS, type Run, type UndoHistory } from "~/undo/history.ts";

export type Delivering = Pick<Run, "id" | "folder" | "session" | "title" | "startedAt">;

function joined(earlier: Change[], later: Change[]) {
  const byPath = new Map(earlier.map((change) => [change.path, change]));
  for (const change of later) {
    const first = byPath.get(change.path);
    const before = first?.before ?? change.before;
    const isEditedBetween = first !== undefined && !isSameState(first.after, change.before);
    const doubt = first?.doubt ?? (isEditedBetween ? ("editedBetween" as const) : undefined);
    if (isSameState(before, change.after)) byPath.delete(change.path);
    else byPath.set(change.path, { path: change.path, before, after: change.after, ...(doubt && { doubt }) });
  }
  return [...byPath.values()];
}

function entryFor({ runs, undone }: History, id: string) {
  const taken = new Set(undone.map((step) => step.run.id));
  const isOfJob = (other: string) => other === id || other.startsWith(`${id}-`);
  const found = runs.findLast((run) => isOfJob(run.id) && !taken.has(run.id));
  if (found) return { id: found.id, found };
  let free = id;
  for (let count = 2; taken.has(free); count++) free = `${id}-${count}`;
  return { id: free, found: undefined };
}

export async function openDelivered(history: UndoHistory, delivering: Delivering) {
  const { id, found } = entryFor(await history.read(), delivering.id);
  let isCounted = found !== undefined;
  return async function record(changes: Change[]) {
    const current = await history.read();
    const whole = await withLineCounts(history.repository, joined(found?.changes ?? [], changes));
    const others = await history.openRuns();
    const run: Run = {
      ...delivering,
      id,
      endedAt: Date.now(),
      changes: whole,
      skipped: [],
      isShared: others.some((other) => other.isAlive && other.run.hasChanged),
      isInterrupted: false,
      reach: "usual",
    };
    const kept = current.runs.filter((each) => each.id !== run.id);
    current.runs = (whole.length > 0 ? [...kept, run] : kept).slice(-MOST_RUNS);
    if (!isCounted) current.recorded++;
    isCounted = true;
    await history.write(current);
    return whole;
  };
}
