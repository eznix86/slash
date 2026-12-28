import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filePauses } from "~/agent/web/pauses.ts";
import { answerOf, searchRig, steppedClock } from "~test/support/search.ts";

const MINUTE = 60_000;

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "pi-pauses-"));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const file = () => join(directory, "search-pauses.json");
const status =
  (code: number, headers: Record<string, string> = {}) =>
  () =>
    new Response("no", { status: code, headers });

function rigOf(given: Parameters<typeof searchRig>[0] = {}) {
  const time = steppedClock();
  const pauses = filePauses(file(), join(directory, "search-pauses.lock"), time.clock);
  const rig = searchRig({ on: ["exa", "parallel"], ...given, clock: time.clock, setup: { pauses } });
  const lengthOf = async () => {
    const pause = (await pauses.all()).exa;
    return pause && pause.why !== "key" ? (pause.until - time.clock.now()) / MINUTE : pause?.why;
  };
  return { ...rig, ...time, pauses, lengthOf };
}

async function searches(rig: ReturnType<typeof rigOf>, count: number) {
  for (let search = 0; search < count; search++) await rig.search().catch(() => {});
}

const asksOf = (rig: ReturnType<typeof rigOf>, id: string) => rig.asked().filter((one) => one === id).length;

test("a service at its limit is left out until its pause ends", async () => {
  const rig = rigOf({ answers: { exa: status(429) } });
  await searches(rig, 4);
  expect(asksOf(rig, "exa")).toBe(1);

  rig.pass(10 * MINUTE);
  await searches(rig, 2);
  expect(asksOf(rig, "exa")).toBe(2);
});

test.each([
  ["a limit", 429, [10, 20, 40, 80, 160, 320, 360]],
  ["an outage", 503, [1, 2, 4, 8, 16, 30, 30]],
])("%s in a row doubles the pause up to its longest", async (_case, code, lengths) => {
  const rig = rigOf({ on: ["exa"], answers: { exa: status(code) } });
  const seen = [];
  for (const length of lengths) {
    await searches(rig, 1);
    seen.push(await rig.lengthOf());
    rig.pass(length * MINUTE);
  }

  expect(seen).toEqual(lengths);
});

test("one good answer sets the pause back", async () => {
  let isDown = true;
  const rig = rigOf({ on: ["exa"], answers: { exa: () => (isDown ? status(429)() : answerOf("fine")) } });
  await searches(rig, 1);
  isDown = false;
  rig.pass(10 * MINUTE);
  await searches(rig, 1);
  isDown = true;
  await searches(rig, 1);

  expect(await rig.lengthOf()).toBe(10);
});

test.each<[string, Record<string, string>, number]>([
  ["retry-after in seconds", { "retry-after": "120" }, 2],
  ["retry-after as a date", { "retry-after": new Date(3 * MINUTE).toUTCString() }, 3],
  ["a reset in seconds", { "x-ratelimit-reset": "300" }, 5],
])("%s sets the length of the pause", async (_case, headers, length) => {
  const rig = rigOf({ on: ["exa"], answers: { exa: status(429, headers) } });
  await searches(rig, 1);

  expect(await rig.lengthOf()).toBe(length);
});

test("a second process sees the pause, and the file holds no query or key", async () => {
  await searches(rigOf({ answers: { exa: status(429) }, keys: { exa: "private-key" } }), 1);
  const second = rigOf();
  await searches(second, 2);

  expect(second.asked()).toEqual(["parallel", "parallel"]);
  expect(await Bun.file(file()).text()).not.toMatch(/private-key|bun/);
  expect((await stat(file())).mode & 0o777).toBe(0o600);
});

test.each(["{", "[]", '{"exa":{"why":"limit"}}'])("a damaged file %p means no pauses", async (content) => {
  await Bun.write(file(), content);
  const rig = rigOf();
  await searches(rig, 1);

  expect(rig.asked()).toEqual(["exa"]);
});

test("when all are paused the one whose pause ends first is tried, and only it", async () => {
  const rig = rigOf({ answers: { exa: status(429), parallel: status(503) } });
  await searches(rig, 1);
  const error = await rig.search().catch((thrown: Error) => thrown.message);

  expect(rig.asked()).toEqual(["exa", "parallel", "parallel"]);
  expect(error).toContain("Exa: limit reached, again in 10 min\nParallel: answered 503");
});

test("a refused key is left out for good, and no request is made when all keys are refused", async () => {
  const rig = rigOf({ keys: { exa: "a", parallel: "b" }, answers: { exa: status(401), parallel: status(403) } });
  await searches(rig, 1);
  rig.pass(24 * 60 * MINUTE);

  await expect(rig.search()).rejects.toThrow("Exa refused the key\nParallel refused the key");
  expect(rig.sent).toHaveLength(2);
});

test("lifting a pause makes the service asked again", async () => {
  const rig = rigOf({ on: ["exa"], keys: { exa: "a" }, answers: { exa: status(401) } });
  await searches(rig, 2);
  expect(rig.sent).toHaveLength(1);

  await rig.pauses.lift("exa");
  await searches(rig, 1);
  expect(rig.sent).toHaveLength(2);
});

test("a refusal that is about the request pauses nothing", async () => {
  const rig = rigOf({ on: ["exa"], answers: { exa: () => answerOf("bad tool", true) } });
  await searches(rig, 2);

  expect(rig.sent).toHaveLength(2);
});

test("a refused key pauses only that key, and the file holds its hash", async () => {
  const keys = { exa: "old-private-key" };
  const rig = rigOf({ on: ["exa"], keys, answers: { exa: status(401) } });
  await searches(rig, 2);
  expect(rig.sent).toHaveLength(1);
  expect(await Bun.file(file()).text()).not.toContain("old-private-key");

  keys.exa = "new-private-key";
  await searches(rig, 1);
  expect(rig.sent).toHaveLength(2);
});

test("a late refusal of an old key does not pause the new one", async () => {
  const rig = rigOf({ on: ["exa"], keys: { exa: "new-key" } });
  await rig.pauses.failed("exa", { why: "key", key: "old-key" });
  await searches(rig, 1);

  expect(rig.sent).toHaveLength(1);
});

test.each([
  ["without a key", {}],
  ["with an entry that has no hash", { exa: "a" }],
])("a key pause does not hold %s", async (_case, keys) => {
  await Bun.write(file(), JSON.stringify({ exa: { why: "key" } }));
  if (Object.keys(keys).length === 0) await rigOf().pauses.failed("exa", { why: "key", key: "removed" });
  const rig = rigOf({ on: ["exa"], keys });
  await searches(rig, 1);

  expect(rig.sent).toHaveLength(1);
});
