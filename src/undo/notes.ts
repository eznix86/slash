import { existsSync } from "node:fs";
import { openHistory } from "~/undo/history.ts";

export async function takeNotes(store: string, session: string) {
  if (!existsSync(store)) return [];
  const history = openHistory(store);
  if ((await history.read()).notes.every((note) => note.session !== session)) return [];
  using _lock = await history.lock();
  const record = await history.read();
  const taken = record.notes.filter((note) => note.session === session);
  record.notes = record.notes.filter((note) => note.session !== session);
  await history.write(record);
  return taken;
}

export async function takeCoverageNews(store: string) {
  if (!existsSync(store)) return false;
  const history = openHistory(store);
  const { coverage } = await history.read();
  if (coverage.kind !== "tooBig" || coverage.isSaid) return false;
  using _lock = await history.lock();
  await history.write({ ...(await history.read()), coverage: { kind: "tooBig", isSaid: true } });
  return true;
}
