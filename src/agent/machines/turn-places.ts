import type { Context } from "@earendil-works/chord/context";
import type { Cursor, EntryRecord, HookApi } from "@earendil-works/pi-durable";
import { noticePlacesOf } from "~/agent/jobs/notices.ts";
import type { TurnPlace } from "~/agent/machines/current.ts";

const PAGE_OF_ENTRIES = 50;

function endsATurn(entry: EntryRecord) {
  const message = entry.model?.[0];
  return message?.role === "assistant" && (message.stopReason === "stop" || message.stopReason === "length");
}

export async function noticedPlaces(api: Pick<HookApi, "entries">, context: Context) {
  const places: TurnPlace[] = [];
  let cursor: Cursor | undefined;
  do {
    const page = await api.entries({}, PAGE_OF_ENTRIES, cursor, context);
    for (const entry of page.items) {
      if (endsATurn(entry)) return places;
      places.push(...noticePlacesOf(entry));
    }
    cursor = page.next;
  } while (cursor !== undefined);
  return places;
}

export const distinct = (places: readonly TurnPlace[]) =>
  places.filter((place, at) => places.findIndex((other) => Bun.deepEquals(other, place)) === at);
