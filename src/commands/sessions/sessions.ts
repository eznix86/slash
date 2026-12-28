import type { App } from "~/app.ts";
import { askSession, deletionFailure, noSessions, titleOf } from "~/commands/sessions/session-list.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { saveCurrentSession } from "~/sessions/current-session.ts";
import { deleteSession } from "~/sessions/delete-session.ts";
import { listSessions } from "~/sessions/list-sessions.ts";
import { describePlace, type PlaceKind } from "~/sessions/place.ts";

export async function sessionsCommand(app: App, { place: kind }: { place: PlaceKind }) {
  const place = await describePlace(kind, process.cwd(), app.home);
  if (app.terminal.opensScreens) {
    const chosen = await askSession(app, place);
    if (!chosen) return;
    saveCurrentSession(place.sessions, chosen.id);
    app.terminal.note(`Current session: ${titleOf(chosen)}`);
    return;
  }
  const sessions = await listSessions(place);
  if (sessions.length === 0) process.stdout.write(`${noSessions(place)}\n`);
  for (const session of sessions) {
    const at = new Date(session.lastActivity).toISOString();
    const row = [session.id, titleOf(session), at, session.messages, session.current ? "current" : ""];
    process.stdout.write(`${row.join("\t").trimEnd()}\n`);
  }
  const words = `${COMMAND_NAME}${kind === "global" ? " g" : ""} sessions`;
  app.terminal.insteadOfList(`Delete one with ${words} delete <id>`);
}

export async function deleteSessionCommand(app: App, { place: kind, id }: { place: PlaceKind; id: string }) {
  const place = await describePlace(kind, process.cwd(), app.home);
  const session = (await listSessions(place)).find((listed) => listed.id === id);
  const title = session ? titleOf(session) : id;
  const deletion = deleteSession(place, id);
  if (deletion.kind === "unknown") {
    const list = kind === "global" ? `${COMMAND_NAME} g sessions` : `${COMMAND_NAME} sessions`;
    throw new Error(`Unknown session: ${id}. See ${list}.`);
  }
  if (deletion.kind !== "deleted") throw new Error(deletionFailure(deletion, title));
  app.terminal.note(`Deleted: ${title}`);
}
