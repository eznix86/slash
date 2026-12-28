import { expect, test } from "bun:test";
import { CompactionEntry, type EntryRecord, SystemEntry } from "@earendil-works/pi-durable";
import { type CacheLife, type Cause, cacheMisses } from "~/agent/usage/cache-misses.ts";

const MINUTE = 60_000;
const life: CacheLife = (_model, retention) => (retention === "long" ? 60 : 5) * MINUTE;

type Sent = {
  read?: number;
  input?: number;
  write?: number;
  hourly?: number;
  model?: string;
  at?: number;
  price?: number;
  stopReason?: string;
};

function request({
  read = 0,
  input = 0,
  write = 0,
  hourly,
  model = "opus",
  at = 0,
  price = 0,
  stopReason = "stop",
}: Sent) {
  const cost = { input: input * price, cacheWrite: write * price * 2 };
  const usage = { input, cacheRead: read, cacheWrite: write, cacheWrite1h: hourly, output: 0, cost };
  const message = { role: "assistant", provider: "p", model, timestamp: at, stopReason, usage, content: [] };
  return { kind: "pi.assistant", model: [message] };
}

function system(sections: Record<string, string>, tools: string[] = []) {
  const toolsAdded = tools.map((name) => ({ name }));
  return { kind: SystemEntry.kind, model: [{ role: "system", content: "", sections, toolsAdded, timestamp: 0 }] };
}

const log = (...entries: object[]) => entries.map((entry, index) => ({ id: index + 1, ...entry }) as EntryRecord);

function missesOf(...entries: object[]) {
  const found = cacheMisses(log(...entries), life);
  if (found.kind !== "listed") throw new Error(found.kind);
  return found;
}

const causesOf = (...entries: object[]) => missesOf(...entries).shown.map(({ causes }) => causes);

const warm = request({ input: 20_000 });
const hit = request({ read: 20_000, input: 100 });

test("a full hit is not a miss, and neither is a small loss", () => {
  expect(missesOf(warm, hit).shown).toEqual([]);
  expect(missesOf(warm, request({ read: 19_200, input: 800 })).shown).toEqual([]);
  expect(missesOf(request({ input: 1000 }), hit, request({ input: 1000 })).shown).toEqual([]);
});

test("a miss counts what was not read again, and prices it by what the request paid for uncached input", () => {
  const [miss] = missesOf(warm, hit, request({ read: 5000, input: 16_000, price: 0.001 })).shown;
  expect(miss!.lost).toBe(15_100);
  expect(miss!.cost).toBeCloseTo(15.1);
});

test("a miss that writes the cache again costs what the writing costs", () => {
  const [miss] = missesOf(warm, hit, request({ write: 21_000, price: 0.001 })).shown;
  expect(miss!.cost).toBeCloseTo(40.2);
});

test("a miss of a model without a price has no cost", () => {
  const [miss] = missesOf(warm, hit, request({ input: 21_000 })).shown;
  expect(miss!.cost).toBeUndefined();
});

const lost = request({ input: 21_000 });

test.each<[string, object, Cause[]]>([
  ["another model", request({ input: 21_000, model: "haiku" }), [{ kind: "model", from: "opus", to: "haiku" }]],
  ["a long pause", request({ input: 21_000, at: 72 * MINUTE }), [{ kind: "pause", milliseconds: 72 * MINUTE }]],
  ["nothing found", lost, []],
])("the cause of a miss: %s", (_name, next, causes) => {
  expect(causesOf(warm, hit, next)).toEqual([causes]);
});

test("a pause is measured against the cache that was written, of five minutes or of an hour", () => {
  const later = request({ write: 21_000, at: 20 * MINUTE });
  const short = request({ read: 20_000, write: 100, hourly: 0 });
  const long = request({ read: 20_000, write: 100, hourly: 100 });
  expect(causesOf(warm, short, later)).toEqual([[{ kind: "pause", milliseconds: 20 * MINUTE }]]);
  expect(causesOf(warm, long, later)).toEqual([[]]);
});

test("without a known cache life, a pause of more than an hour is a cause", () => {
  const after = (minutes: number) =>
    cacheMisses(log(warm, hit, request({ input: 21_000, at: minutes * MINUTE })), () => undefined);
  expect(after(61)).toMatchObject({ shown: [{ causes: [{ kind: "pause" }] }] });
  expect(after(59)).toMatchObject({ shown: [{ causes: [] }] });
});

test("changed instructions and changed tools are causes of their own", () => {
  const before = [system({ workspace: "a" }, ["bash"]), warm, hit];
  expect(causesOf(...before, system({ workspace: "b" }), lost)).toEqual([[{ kind: "instructions" }]]);
  expect(causesOf(...before, system({}, ["read"]), lost)).toEqual([[{ kind: "tools" }]]);
});

test("a compaction is the cause, and its restated instructions are not a change", () => {
  const prompt = system({ workspace: "a" }, ["bash"]);
  const summary = { kind: CompactionEntry.kind, head: 2, model: [] };
  expect(causesOf(prompt, warm, hit, summary, prompt, lost)).toEqual([[{ kind: "compacted" }]]);
});

test("failed and aborted requests are not compared", () => {
  const failed = request({ input: 30_000, stopReason: "error" });
  const aborted = request({ input: 30_000, stopReason: "aborted" });
  expect(missesOf(warm, hit, failed, aborted, hit).shown).toEqual([]);
});

test("a provider that reports no cache use has no list", () => {
  expect(cacheMisses(log(warm, lost), life)).toEqual({ kind: "unreported" });
});

test("only the five most expensive misses are listed, and the rest are counted", () => {
  const found = missesOf(warm, hit, ...[1, 2, 3, 4, 5, 6, 7].map((price) => request({ input: 21_000, price })));
  expect(found.shown.map(({ cost, lost }) => Math.round(cost! / lost))).toEqual([7, 6, 5, 4, 3]);
  expect(found.more).toBe(2);
});
