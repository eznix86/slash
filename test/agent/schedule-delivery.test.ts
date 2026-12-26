import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { openNodeJsonlStorage } from "@earendil-works/pi-durable/storage/jsonl/node";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import { removeSaved } from "~/agent/schedules/saved.ts";
import { SchedulesDoc } from "~/agent/schedules/store.ts";
import { localTime } from "~/agent/schedules/when.ts";
import { until } from "~test/support/background.ts";
import { textOf } from "~test/support/subagents.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

setDefaultTimeout(20_000);

const HOUR = 60 * 60 * 1000;
const cleanups: (() => Promise<unknown>)[] = [];
const zoneOfTheTests = process.env.TZ;
afterEach(async () => {
  process.env.TZ = zoneOfTheTests ?? "UTC";
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function manualClock() {
  let ahead = 0;
  const timers = new Set<() => void>();
  let zone = "UTC";
  return {
    zone: () => zone,
    move: (to: string) => void (zone = to),
    now: () => Date.now() + ahead,
    after(_milliseconds: number, ring: () => void) {
      timers.add(ring);
      return { [Symbol.dispose]: () => void timers.delete(ring) };
    },
    pass(milliseconds: number) {
      ahead += milliseconds;
      for (const ring of [...timers]) {
        timers.delete(ring);
        ring();
      }
    },
  };
}

async function chat(reopened?: { directory: string; clock: ReturnType<typeof manualClock> }) {
  const directory = reopened?.directory ?? (await mkdtemp(join(tmpdir(), "pi-schedules-")));
  if (!reopened) cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const clock = reopened?.clock ?? manualClock();
  const { faux, models } = fauxModels({ id: "model" });
  const requests: string[][] = [];
  let gate: PromiseWithResolvers<"answer" | "fail"> | undefined;
  const respond: FauxResponseFactory = async (request, options) => {
    requests.push(request.messages.flatMap((one) => (one.role === "user" ? [textOf(one.content)] : [])));
    if (gate) {
      const aborted = new Promise<"aborted">((resolve) =>
        options?.signal?.addEventListener("abort", () => resolve("aborted")),
      );
      const how = await Promise.race([gate.promise, aborted]);
      if (how === "aborted") return fauxAssistantMessage([], { stopReason: "aborted" });
      if (how === "fail") return fauxAssistantMessage([], { stopReason: "error", errorMessage: "gone" });
    }
    return fauxAssistantMessage("Done.");
  };
  faux.setResponses(Array.from({ length: 40 }, () => respond));
  const session = join(directory, "session");
  const agent = await openAgent(
    {
      ...fauxAgentOptions(directory, models),
      clock,
    },
    context,
  );
  cleanups.push(() => agent[Symbol.asyncDispose]());
  const conversation = conversationWith(agent);
  const tool = agent.schedules.extension.tools![0]!;
  const api = (taskId: number) => ({
    conversationId: agent.root.id,
    taskId,
    commit: (change: Parameters<typeof agent.harness.commit>[0]) => agent.harness.commit(change, context),
  });
  const use = (args: object, taskId = 1000) => tool.execute(args as never, api(taskId) as never, context);
  const doc = async () => (await agent.harness.snapshot(SchedulesDoc, agent.root.id, context))!;

  return {
    directory,
    agent,
    conversation,
    clock,
    requests,
    doc,
    use,
    create: (when: string, title = "wake", taskId = 1000) =>
      use({ action: "create", when, title, prompt: `please ${title}` }, taskId),
    hold: () => (gate = Promise.withResolvers()),
    release(how: "answer" | "fail") {
      gate?.resolve(how);
      gate = undefined;
    },
    due: () => requests.at(-1)!.filter((text) => text.includes("is due")).length,
    hasMark: () => existsSync(join(session, "schedules")),
    session,
  };
}

const once = () => localTime(Date.now() + HOUR + 1000).concat("");

async function queuedBehindABusyRun() {
  const it = await chat();
  await it.conversation.startSchedules();
  await it.create(once());
  it.hold();
  await it.conversation.submit({ text: "go", delivery: "prompt" });
  await until(() => it.requests.length === 1 || undefined);
  it.clock.pass(2 * HOUR);
  await until(async () => (await it.doc()).runs.length === 1 || undefined);
  return it;
}

async function dropped(how: "stopped" | "failed") {
  const it = await queuedBehindABusyRun();
  if (how === "stopped") await it.conversation.abort();
  else it.release("fail");
  await it.conversation.waitUntilIdle();
  it.release("answer");
  await until(async () => (await it.doc()).runs.length === 0 || undefined);
  return it;
}

async function say(it: Awaited<ReturnType<typeof chat>>, text: string) {
  const id = await it.conversation.submit({ text, delivery: "prompt" });
  await it.conversation.settled(id);
  await it.conversation.waitUntilIdle();
}

for (const how of ["stopped", "failed"] as const) {
  test(`a queued single alarm of a ${how} turn comes with the next message, once`, async () => {
    const it = await dropped(how);
    expect((await it.doc()).schedules).toHaveLength(1);
    await say(it, "next");
    expect(it.due()).toBe(1);
    await say(it, "again");
    expect(it.due()).toBe(1);
    expect((await it.doc()).schedules).toEqual([]);
    expect(JSON.stringify(await it.conversation.lastExchange())).not.toContain("failed");
    expect(it.requests.at(-1)!.join()).not.toContain("· failed");
    expect(it.hasMark()).toBe(false);
  });
}

test("a dropped alarm comes again at the next check, not at once, and only once", async () => {
  const it = await dropped("stopped");
  const before = it.requests.length;
  it.clock.pass(1000);
  await Bun.sleep(100);
  expect(it.requests.length).toBe(before);
  it.clock.pass(60_000);
  await until(() => (it.requests.length > before ? true : undefined));
  await until(async () => (await it.doc()).schedules.length === 0 || undefined);
  expect(it.due()).toBe(1);
  it.clock.pass(HOUR);
  await Bun.sleep(100);
  expect(it.requests.length).toBe(before + 1);
});

test("a replay of create after its single time has passed gives the same schedule", async () => {
  const it = await chat();
  const when = once();
  await it.create(when);
  it.clock.pass(2 * HOUR);
  const again = await it.create(when);
  expect((await it.doc()).schedules).toHaveLength(1);
  expect(JSON.stringify(again)).toContain((await it.doc()).schedules[0]!.id);
});

test("create writes the mark before the schedule", async () => {
  const it = await chat();
  const seen: boolean[] = [];
  await it.agent.harness.observeDoc(
    SchedulesDoc,
    it.agent.root.id,
    { advance: () => void seen.push(it.hasMark()), end: () => {} },
    context,
  );
  await it.create(once());
  await until(() => (seen.length > 0 ? true : undefined));
  expect(seen.at(-1)).toBe(true);
});

test("removing the last schedule removes the mark", async () => {
  const it = await chat();
  await it.create(once());
  expect(it.hasMark()).toBe(true);
  await it.conversation.removeSchedule((await it.doc()).schedules[0]!.id);
  expect(it.hasMark()).toBe(false);
});

test("leaving between the check and its commit starts no run", async () => {
  const it = await chat();
  await it.conversation.startSchedules();
  await it.create(once());
  await until(async () => (await it.doc()).schedules.length === 1 || undefined);
  await Bun.sleep(50);
  it.clock.pass(2 * HOUR);
  await it.conversation.pauseSchedules();
  await Bun.sleep(100);
  expect(it.requests).toEqual([]);
});

test("removing a schedule withdraws its queued message and keeps the other one", async () => {
  const it = await chat();
  await it.conversation.startSchedules();
  await it.create(once(), "first", 1);
  await it.create(once(), "second", 2);
  it.hold();
  await it.conversation.submit({ text: "go", delivery: "prompt" });
  await until(() => it.requests.length === 1 || undefined);
  it.clock.pass(2 * HOUR);
  await until(async () => (await it.doc()).runs.length === 2 || undefined);
  const first = (await it.doc()).schedules.find((one) => one.title === "first")!;
  await it.conversation.removeSchedule(first.id);
  expect(await it.conversation.queued()).toEqual([]);
  it.clock.pass(0);
  await until(async () => (await it.doc()).runs.length === 1 || undefined);
  it.release("answer");
  await until(async () => (await it.doc()).schedules.length === 0 || undefined);
  const heard = it.requests.at(-1)!.join("\n");
  expect(heard).not.toContain("please first");
  expect(heard.split("please second")).toHaveLength(2);
});

test("removing a schedule of a closed chat withdraws its queued message", async () => {
  const it = await queuedBehindABusyRun();
  const [{ id } = { id: "" }] = (await it.doc()).schedules;
  const { submission } = (await it.doc()).runs[0]!;
  await it.agent[Symbol.asyncDispose]();
  await removeSaved(it.session, id, context);
  const storage = await openNodeJsonlStorage(it.session, context, { readOnly: true });
  expect(await storage.submission(submission, context)).toMatchObject({ status: "unanswered", reason: "aborted" });
  await storage.close(context);
  expect(it.hasMark()).toBe(false);
});

const EAST = "Etc/GMT-3";
const FAR_EAST = "Etc/GMT-12";
const inUtc = (hoursAhead: number) => new Date(Date.now() + hoursAhead * HOUR).toISOString().slice(0, 19);
const forms: [string, () => string][] = [
  ["repeating", () => `0 ${new Date(Date.now() + 6 * HOUR).getUTCHours()} * * *`],
  ["single", () => `${inUtc(6).slice(0, 13)}:00:00`],
];

async function nextIn(it: Awaited<ReturnType<typeof chat>>) {
  const { state } = (await it.doc()).schedules[0]!;
  return state.kind === "active" ? state.next : undefined;
}

for (const [form, when] of forms) {
  for (const how of ["in a running chat", "after reopening"]) {
    test(`a ${form} schedule means the same local time after a change of zone ${how}`, async () => {
      let it = await chat();
      await it.conversation.startSchedules();
      await it.create(when());
      const before = (await nextIn(it))!;
      if (how === "after reopening") {
        await it.agent[Symbol.asyncDispose]();
        it.clock.move(EAST);
        it = await chat(it);
        await it.conversation.startSchedules();
      } else {
        it.clock.move(EAST);
        it.clock.pass(1000);
      }
      await until(async () => (await nextIn(it)) === before - 3 * HOUR || undefined);
      expect(it.requests).toEqual([]);
      it.clock.pass(before - 3 * HOUR - it.clock.now() + 1000);
      await until(() => (it.requests.length === 1 ? true : undefined));
      await it.conversation.waitUntilIdle();
      it.clock.pass(HOUR);
      await Bun.sleep(100);
      expect(it.requests).toHaveLength(1);
      expect(it.due()).toBe(1);
    });
  }
}

test("a single time that is past in the new zone runs once at the next check", async () => {
  const it = await chat();
  await it.conversation.startSchedules();
  await it.create(inUtc(6));
  it.clock.move(FAR_EAST);
  it.clock.pass(60_000);
  await until(async () => (await it.doc()).schedules.length === 0 || undefined);
  it.clock.pass(12 * HOUR);
  await Bun.sleep(100);
  expect(it.requests).toHaveLength(1);
  expect(it.due()).toBe(1);
});
