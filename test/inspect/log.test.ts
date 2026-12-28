import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFile, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHECK, type Line, openLog } from "~/inspect/log.ts";

let home = "";

beforeEach(async () => (home = await mkdtemp(join(tmpdir(), "slash-inspect-log-"))));
afterEach(() => rm(home, { recursive: true, force: true }));

const now = Date.parse("2026-06-10T00:00:00Z");
const line = (changed: Partial<Line> = {}): Line => ({
  key: "npm:a:1.0.0",
  print: "sha512-a",
  verdict: "safe",
  finding: "fine",
  file: "",
  read: "model",
  model: "m",
  date: new Date(now).toISOString(),
  check: CHECK,
  ...changed,
});

const found = async (at = now, known = line()) => (await openLog(home).answers(at))(known)?.verdict;

test("an answer is found by its key and fingerprint, and only its owner can read the file", async () => {
  const log = openLog(home);
  await log.add([line()]);
  expect(await found()).toBe("safe");
  expect(await found(now, line({ print: "sha512-b" }))).toBeUndefined();
  expect(await found(now, line({ key: "npm:b:1.0.0" }))).toBeUndefined();
  expect((await stat(log.path)).mode & 0o777).toBe(0o600);
});

test("a script is known by its content alone", async () => {
  await openLog(home).add([line({ key: "script:/one/a.sh" })]);
  expect(await found(now, line({ key: "script:/two/b.sh" }))).toBe("safe");
});

test("unsure counts for one day, and safe stays", async () => {
  await openLog(home).add([line({ verdict: "unsure" }), line({ key: "npm:b:1.0.0" })]);
  const later = now + 25 * 3_600_000;
  expect([await found(now + 3_600_000), await found(later)]).toEqual(["unsure", undefined]);
  expect(await found(later, line({ key: "npm:b:1.0.0" }))).toBe("safe");
});

test("an answer of another version of the check does not count", async () => {
  await openLog(home).add([line({ check: CHECK - 1 })]);
  expect(await found()).toBeUndefined();
});

test("a torn last line is left alone and the next answer is read", async () => {
  const log = openLog(home);
  await log.add([line()]);
  await appendFile(log.path, '{"key":"npm:torn');
  await log.add([line({ key: "npm:b:1.0.0" })]);
  expect([await found(), await found(now, line({ key: "npm:b:1.0.0" }))]).toEqual(["safe", "safe"]);
});

test("two processes that write at once lose nothing", async () => {
  const worker = join(import.meta.dir, "..", "support", "inspect-log-worker.ts");
  const writers = ["one", "two"].map((name) => Bun.spawn([process.execPath, worker, home, name]));
  expect(await Promise.all(writers.map((writer) => writer.exited))).toEqual([0, 0]);
  const lines = (await Bun.file(openLog(home).path).text()).split("\n").filter(Boolean);
  expect(lines.map((one) => JSON.parse(one).key)).toHaveLength(80);
}, 20_000);
