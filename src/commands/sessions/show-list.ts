import type { App } from "~/app.ts";
import { openChat } from "~/commands/chat/chat.ts";
import { type Asked, chooseFromList, destinationOf, STILL_WORKING } from "~/commands/sessions/one-list.ts";
import { saveCurrentSession } from "~/sessions/current-session.ts";
import type { Place } from "~/sessions/place.ts";
import { currentTab } from "~/sessions/tab.ts";
import { giveToTab } from "~/sessions/tab-sessions.ts";

export async function showList(app: App, place: Place, startsAt: Asked["startsAt"]) {
  const chosen = await chooseFromList(app, { place, startsAt });
  if (!chosen) return;
  const destination = await destinationOf(app, place, chosen);
  if (destination.kind === "visit") return openChat(app, destination.visit);
  if (destination.kind === "held") return app.terminal.note(STILL_WORKING);
  const { id, title } = destination;
  const tab = currentTab();
  if (tab) await giveToTab(place.sessions, tab, id);
  saveCurrentSession(place.sessions, id);
  app.terminal.note(`Current session: ${title}`);
}
