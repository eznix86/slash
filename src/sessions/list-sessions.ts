import { join } from "node:path";
import { currentSession } from "~/sessions/current-session.ts";
import type { Place } from "~/sessions/place.ts";
import { sessionIds } from "~/sessions/session-ids.ts";
import { sessionName } from "~/sessions/session-name.ts";
import { summarizeSession } from "~/sessions/session-summary.ts";

export async function listSessions(place: Place) {
  const ids = sessionIds(place.sessions);
  const current = await currentSession(place.sessions, ids);
  return ids
    .flatMap((id) => {
      const path = join(place.sessions, id);
      const summary = readableSummary(path);
      return summary ? [{ id, ...summary, name: sessionName(path), current: id === current }] : [];
    })
    .sort((one, other) => other.lastActivity - one.lastActivity || other.id.localeCompare(one.id));
}

export function readableSummary(path: string) {
  try {
    return summarizeSession(path);
  } catch {
    return undefined;
  }
}

export type ListedSession = Awaited<ReturnType<typeof listSessions>>[number];
