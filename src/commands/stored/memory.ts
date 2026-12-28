import type { App } from "~/app.ts";
import { liveStored } from "~/commands/stored/live-stored.ts";
import type { Home } from "~/config/home.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { type Change, type Note } from "~/memory/notes.ts";
import { type Memory, type MemoryFile, openMemory } from "~/memory/store.ts";
import { describePlace, globalDirectory, type Place, type PlaceKind } from "~/sessions/place.ts";

export function memoryFor(place: Place, home: Home): Memory {
  const global = globalDirectory(home);
  if (place.kind === "global") return openMemory({ kind: "global", globalDirectory: global });
  return openMemory({ kind: "folder", directory: place.sessions, globalDirectory: global });
}

export async function memoryCommand(app: App, { place: kind }: { place: PlaceKind }) {
  const place = await describePlace(kind, process.cwd(), app.home);
  if (app.terminal.opensScreens) return showMemory(app, place);
  const notes = await fileOf(memoryFor(place, app.home)).notes();
  if (notes.length === 0) process.stdout.write("Nothing remembered yet\n");
  for (const { text, date } of notes) {
    process.stdout.write(`${clean(text).replace(/\s+/g, " ")}${date ? ` (${date})` : ""}\n`);
  }
  app.terminal.insteadOfList(`To change it, run ${COMMAND_NAME} <what to remember or forget>`);
}

export async function showMemory(app: App, place: Place) {
  const file = fileOf(memoryFor(place, app.home));
  const store = {
    load: () => file.notes(),
    change: async (change: Change) => (await file.change(change, { isByUser: true })).notes,
  };
  await liveStored<Note[], Change>(store, ({ state, problem, change }, watch) =>
    app.terminal.editMemory(
      { title: place.kind === "global" ? "Global memory" : "Memory", notes: state, problem, change },
      watch,
    ),
  );
}

function fileOf(memory: Memory): MemoryFile {
  switch (memory.kind) {
    case "folder":
      return memory.folder;
    case "global":
      return memory.global;
  }
}
