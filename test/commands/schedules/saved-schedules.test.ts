import { afterEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness, ROOT_CONVERSATION_ID, type TaskId } from "@earendil-works/pi-durable";
import { openNodeJsonlStorage } from "@earendil-works/pi-durable/storage/jsonl/node";
import { hasSchedules, markScheduled, unmarkScheduled } from "~/agent/schedules/mark.ts";
import { schedulesOf } from "~/agent/schedules/store.ts";
import type { App } from "~/app.ts";
import { readAgain, savedSchedules } from "~/commands/schedules/saved-schedules.ts";
import { mapAtMost } from "~/support/map-at-most.ts";

let directory: string;
afterEach(() => rm(directory, { recursive: true, force: true }));

async function sessionWith(app: App, id: string, titles: string[]) {
  const session = join(app.home.directory, "global", id);
  mkdirSync(session, { recursive: true });
  const saved = await Harness.open(
    await openNodeJsonlStorage(session, context),
    { models: createModels(), registry: createRegistry() },
    context,
  );
  await saved.root(context);
  await saved.commit(async (tx) => {
    const doc = await schedulesOf(tx, ROOT_CONVERSATION_ID);
    doc.schedules = titles.map((title) => ({
      id: title,
      call: 1 as TaskId,
      title,
      prompt: title,
      when: { kind: "repeating", expression: "0 9 * * *" },
      state: { kind: "active", next: Date.now() },
      failures: 0,
    }));
  }, context);
  await saved.close(context);
  markScheduled(session);
  return session;
}

async function home() {
  directory = await mkdtemp(join(tmpdir(), "pi-saved-"));
  return { home: { directory }, clock: { now: Date.now }, terminal: { warn: () => {} } } as unknown as App;
}

const first = "2026-01-01T00-00-00-000Z";
const second = "2026-01-02T00-00-00-000Z";

test("no more than the limit are read at once, and the results keep their order", async () => {
  directory = "";
  let open = 0;
  let most = 0;
  const results = await mapAtMost(3, [...Array(10).keys()], async (item) => {
    most = Math.max(most, ++open);
    await Bun.sleep(10 - item);
    open--;
    return item;
  });
  expect(most).toBe(3);
  expect(results).toEqual([...Array(10).keys()]);
});

test("after a change only the changed session is read again", async () => {
  const app = await home();
  const changed = await sessionWith(app, first, ["a"]);
  const untouched = await sessionWith(app, second, ["b"]);
  const saved = await savedSchedules(app);
  unmarkScheduled(untouched);
  const again = await readAgain(app, saved, changed);
  expect(again.map((one) => one.title).sort()).toEqual(["a", "b"]);
});

test("a session found without schedules loses its mark", async () => {
  const app = await home();
  const session = await sessionWith(app, first, []);
  expect(await savedSchedules(app)).toEqual([]);
  expect(hasSchedules(session)).toBe(false);
});
