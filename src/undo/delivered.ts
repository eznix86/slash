import { type Change, withLineCounts } from "~/undo/changes.ts";
import { isSameState } from "~/undo/file-state.ts";
import { MOST_RUNS, type Run, type UndoHistory } from "~/undo/history.ts";

export type Delivering = Pick<Run, "id" | "folder" | "session" | "title" | "startedAt">;

function joined(earlier: Change[], later: Change[]) {
  const byPath = new Map(earlier.map((change) => [change.path, change]));
  for (const change of later) {
    const before = byPath.get(change.path)?.before ?? change.before;
    if (isSameState(before, change.after)) byPath.delete(change.path);
    else byPath.set(change.path, { path: change.path, before, after: change.after });
  }
  return [...byPath.values()];
}

export async function recordDelivered(history: UndoHistory, delivering: Delivering, changes: Change[]) {
  const record = await history.read();
  const earlier = record.runs.find((run) => run.id === delivering.id);
  const whole = await withLineCounts(history.repository, joined(earlier?.changes ?? [], changes));
  const others = await history.openRuns();
  const run: Run = {
    ...delivering,
    endedAt: Date.now(),
    changes: whole,
    skipped: [],
    isShared: others.some((other) => other.isAlive && other.run.hasChanged),
    isInterrupted: false,
    reach: "usual",
  };
  const kept = record.runs.filter((each) => each.id !== run.id);
  record.runs = (whole.length > 0 ? [...kept, run] : kept).slice(-MOST_RUNS);
  if (!earlier) record.recorded++;
  await history.write(record);
  return whole;
}
