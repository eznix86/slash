import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { summarizeSession } from "~/sessions/session-summary.ts";

let session: string;
beforeEach(async () => {
  session = join(await mkdtemp(join(tmpdir(), "pi-summary-")), "session");
  await mkdir(session);
});
afterEach(() => rm(join(session, ".."), { recursive: true, force: true }));

function commit(kind: string, message: Record<string, unknown>) {
  const value = { model: [message], kind, id: 7, conversationId: 1 };
  return `${JSON.stringify({ format: 1, type: "commit", seq: 1, writes: [{ type: "entry", value }] })}\n`;
}

const user = (content: string, timestamp: number) => commit("pi.user", { role: "user", content, timestamp });
const assistant = (stopReason: string, timestamp: number) =>
  commit("pi.assistant", { role: "assistant", content: [], stopReason, timestamp });

test("the title is the first line of the first message, and answers and messages are counted", async () => {
  await Bun.write(
    join(session, "main.jsonl"),
    user('\nfirst "quoted" line\nsecond', 1000) +
      assistant("toolUse", 2000) +
      assistant("stop", 3000) +
      user("steer", 4000) +
      assistant("error", 5000),
  );
  expect(summarizeSession(session)).toEqual({ title: 'first "quoted" line', messages: 3, lastActivity: 5000 });
});

test("a half-written last line is left out, and nothing is written", async () => {
  const file = join(session, "main.jsonl");
  await Bun.write(file, user("hello", 1000));
  await appendFile(file, user("half", 2000).slice(0, -20));
  const before = await Bun.file(file).text();
  expect(summarizeSession(session)).toEqual({ title: "hello", messages: 1, lastActivity: 1000 });
  expect(await Bun.file(file).text()).toBe(before);
});

test("a session without a message, or without a file, has no summary", async () => {
  expect(summarizeSession(session)).toBeUndefined();
  await Bun.write(join(session, "main.jsonl"), '{"format":1,"type":"commit","seq":1,"writes":[]}\n');
  expect(summarizeSession(session)).toBeUndefined();
});
