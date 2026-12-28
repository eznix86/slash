import { basename } from "node:path";
import type { App } from "~/app.ts";
import { type Claim, claimAgent } from "~/commands/run/claim.ts";
import { endOlderHost } from "~/commands/tasks/older-task.ts";
import type { Visit } from "~/commands/chat/stay.ts";
import { enterFolder } from "~/commands/tasks/task-folder.ts";
import { saveCurrentSession } from "~/sessions/current-session.ts";
import { type PlaceKind, placeKindOf } from "~/sessions/place.ts";
import type { TaskRecord } from "~/tasks/record.ts";

export type TaskChoice = { kind: "open" | "continue"; record: TaskRecord };

export async function visitFor(app: App, { kind, record }: TaskChoice): Promise<Visit> {
  if (kind === "open" && !(await endOlderHost(app, record))) return { kind: "task", record };
  const place = placeKindOf(record.session, app.home);
  return visitSession(app, place, record.session, {
    enter: () => enterFolder(record),
    onLeft: record.fromForeground ? (claim) => saveCurrentSession(claim.place.sessions, claim.session.id) : undefined,
  });
}

type Entering = { enter: () => void; onLeft?: (claim: Claim) => void };

export async function visitSession(
  app: App,
  place: PlaceKind,
  path: string,
  { enter, onLeft }: Entering,
): Promise<Extract<Visit, { kind: "session" }>> {
  const session = { kind: "named", id: basename(path) } as const;
  const before = process.cwd();
  enter();
  try {
    const claim = await claimAgent(app, place, session, { measures: "turns" });
    const leftFinished = onLeft && (() => onLeft(claim));
    return { kind: "session", claim, options: { place, session }, shows: "conversation", leftFinished };
  } catch (error) {
    process.chdir(before);
    throw error;
  }
}
