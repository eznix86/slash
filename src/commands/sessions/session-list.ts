import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Deletion } from "~/sessions/delete-session.ts";
import type { ListedSession } from "~/sessions/list-sessions.ts";
import type { Place } from "~/sessions/place.ts";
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
