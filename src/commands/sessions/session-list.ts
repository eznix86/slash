import type { App } from "~/app.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { currentSessionNow } from "~/sessions/current-session.ts";
import { type Deletion, deleteSession } from "~/sessions/delete-session.ts";
import { type ListedSession, listSessions } from "~/sessions/list-sessions.ts";
import type { Place } from "~/sessions/place.ts";
import { sessionIds } from "~/sessions/session-ids.ts";
import { counted } from "~/support/counted.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const titleOf = ({ title, name }: ListedSession) => cut(clean(name ?? title), 200);

export function noSessions(place: Place) {
  return place.kind === "global"
    ? `No global sessions yet. Start one with ${COMMAND_NAME} g <prompt>.`
    : `No sessions in this folder yet. Start one with ${COMMAND_NAME} <prompt>.`;
}

export async function askSession(app: App, place: Place, openId?: string) {
  let sessions = await listSessions(place);
  if (sessions.length === 0) {
    app.terminal.note(noSessions(place));
    return undefined;
  }
  const rows = () =>
    sessions.map((session) => ({
      value: session.id,
      label: titleOf(session),
      hint: `${age(session.lastActivity)} · ${counted(session.messages, "message")}`,
      keepsHint: true,
      tag: session.current ? "current" : undefined,
      cannotDelete: session.id === openId ? "open now" : undefined,
    }));

  function remove(id: string) {
    const title = titleOf(sessions.find((session) => session.id === id)!);
    const deletion = deleteSession(place, id);
    const ids = sessionIds(place.sessions);
    const current = currentSessionNow(place.sessions, ids);
    sessions = sessions
      .filter((session) => ids.includes(session.id))
      .map((session) => ({ ...session, current: session.id === current }));
    const note = deletion.kind === "deleted" ? `Deleted: ${title}` : deletionFailure(deletion, title);
    return { options: rows(), note };
  }

  const answer = await app.terminal.chooseOrDelete(
    place.kind === "global" ? "Choose a global session" : "Choose a session",
    rows(),
    sessions.find((session) => session.current)?.id,
    remove,
  );
  if (answer.kind === "emptied") {
    app.terminal.note(`${answer.note} · no sessions left`);
    return undefined;
  }
  return sessions.find((session) => session.id === answer.value)!;
}

export function deletionFailure(deletion: Exclude<Deletion, { kind: "deleted" }>, title: string) {
  switch (deletion.kind) {
    case "busy":
      return "Another run is working here";
    case "unknown":
      return `Already gone: ${title}`;
    case "refused":
      return `Not deleted (${deletion.code}): ${title}`;
    case "partial":
      return `Partly deleted, files remain: ${title}`;
  }
}

export function age(since: number) {
  const passed = Date.now() - since;
  if (passed < MINUTE) return "just now";
  if (passed < HOUR) return `${Math.floor(passed / MINUTE)} min ago`;
  if (passed < DAY) return `${Math.floor(passed / HOUR)} h ago`;
  return `${counted(Math.floor(passed / DAY), "day")} ago`;
}
