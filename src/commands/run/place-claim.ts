import type { App } from "~/app.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { chooseSession, type SessionPick } from "~/sessions/choose-session.ts";
import { describePlace, type PlaceKind } from "~/sessions/place.ts";
import { sessionName } from "~/sessions/session-name.ts";
import { summarizeSession } from "~/sessions/session-summary.ts";
import { tryShare } from "~/support/lock.ts";

const LATER = ". Try again when it has ended.";

export async function claimPlace(app: App, kind: PlaceKind, pick: SessionPick, { offersWaysOut = false } = {}) {
  const place = await describePlace(kind, process.cwd(), app.home);
  const busy = `Another run is already working in ${place.kind === "global" ? "the global conversation" : place.cwd}`;
  const folder = tryShare(place.lockFile);
  if (!folder) throw new Error(`${busy}${LATER}`);
  try {
    const session = await chooseSession(place, pick);
    if (session.kind === "busy") {
      const title = sessionName(session.path) ?? summarizeSession(session.path)?.title;
      const named = title === undefined ? "" : `, on "${cut(clean(title), 60)}"`;
      const ways = offersWaysOut ? waysOut(place.kind) : LATER;
      throw new Error(`${busy}${named}${ways}`);
    }
    return {
      place,
      session,
      [Symbol.dispose]() {
        using _folder = folder;
        session[Symbol.dispose]();
      },
    };
  } catch (error) {
    folder[Symbol.dispose]();
    throw error;
  }
}

export type PlaceClaim = Awaited<ReturnType<typeof claimPlace>>;

function waysOut(kind: PlaceKind) {
  const command = kind === "global" ? `${COMMAND_NAME} g` : COMMAND_NAME;
  return `. Use ${command} new <prompt> for a new session, or ${command} sessions to choose another.`;
}
