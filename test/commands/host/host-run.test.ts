import { afterEach, beforeEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import {
  fauxAssistantMessage,
  fauxProvider,
  type FauxResponseFactory,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as agents from "~/agent/open-agent.ts";
import { newestEntry } from "~/agent/transcript/follow.ts";
import type { AppOptions } from "~/app.ts";
import { createHostRun, type HostRun } from "~/commands/host/host-run.ts";
import { createHostScreen } from "~/commands/host/host-screen.ts";
import { openHome } from "~/config/home.ts";
import type { Alert } from "~/support/alert.ts";
import { openTaskStore } from "~/tasks/store.ts";
import { git } from "~test/jobs/project.ts";
import { until } from "~test/support/background.ts";
import { manualClock } from "~test/support/manual-clock.ts";
import { textOf } from "~test/support/subagents.ts";

setDefaultTimeout(20_000);

const MODEL = { provider: "faux", modelId: "small" };
const OTHER = { provider: "faux", modelId: "big" };
const BEFORE_THE_CACHE_EXPIRES_MS = 58 * 60_000;
const LONG = `long ${"text ".repeat(10_000)}`;

let root: string;
let folder: string;
let cwd: string;
let home: string | undefined;
let finishing: (() => Promise<void>) | undefined;

beforeEach(async () => {
  cwd = process.cwd();
  home = process.env.SLASH_HOME;
  root = await realpath(await mkdtemp(join(tmpdir(), "host-run-")));
  folder = join(root, "project");
  await mkdir(folder);
  process.env.SLASH_HOME = join(root, "home");
  process.chdir(folder);
});

afterEach(async () => {
  await finishing?.().catch(() => {});
  finishing = undefined;
  process.chdir(cwd);
  if (home === undefined) delete process.env.SLASH_HOME;
  else process.env.SLASH_HOME = home;
  await rm(root, { recursive: true, force: true });
});

function model() {
  const summaries: string[] = [];
  const heard: string[] = [];

  const respond: FauxResponseFactory = ({ messages }) => {
    if (JSON.stringify(messages[0]).includes("context summarization assistant")) {
      summaries.push("asked");
      return fauxAssistantMessage("What happened so far.");
    }
    const asked = messages.findLastIndex((message) => message.role === "user");
    const prompt = messages[asked]!;
    const text = prompt.role === "user" ? textOf(prompt.content) : "";
    const steps = messages.slice(asked + 1).filter((message) => message.role === "toolResult").length;
    heard.push(text);
    if (text === "fail") return fauxAssistantMessage([], { stopReason: "error", errorMessage: "the model is gone" });
    if (text === "ask" && steps < 2) {
      const choices = [
        { label: "Yes", explanation: "go on" },
        { label: "No", explanation: "stop here" },
      ];
      return fauxAssistantMessage(fauxToolCall("ask_user", { question: `Question ${steps + 1}?`, choices }), {
        stopReason: "toolUse",
      });
    }
    if (text === "plan" && steps === 0) {
      const schedule = { action: "create", when: "0 9 1 1 *", title: "new year", prompt: "greet" };
      return fauxAssistantMessage(fauxToolCall("schedule", schedule), { stopReason: "toolUse" });
    }
    return fauxAssistantMessage(`Heard ${text.slice(0, 12)}`);
  };

  const faux = fauxProvider({ provider: "faux", models: [{ id: MODEL.modelId }, { id: OTHER.modelId }] });
  for (const each of faux.provider.getModels()) Object.assign(each, { promptCache: { short: 300, long: 3600 } });
  faux.setResponses(Array.from({ length: 40 }, () => respond));
  return { provider: faux.provider, summaries, heard };
}

async function hosted({ settings = {} } = {}) {
  const at = await openHome();
  await writeFile(at.authFile, JSON.stringify({ faux: { type: "api_key", key: "stored-key" } }), { mode: 0o600 });
  await writeFile(at.settingsFile, JSON.stringify(settings));
  const { provider, summaries, heard } = model();
  const clock = manualClock();
  const alerts: Alert[] = [];
  const broken = Promise.withResolvers<void>();
  const screen = createHostScreen(() => {});
  const peer = { closed: new Promise<void>(() => {}) };
  const options: AppOptions = {
    home: at,
    providers: [provider],
    defaultModel: MODEL,
    terminal: { intro() {}, warn() {}, isInteractive: true } as unknown as AppOptions["terminal"],
    clock,
    notifier: (alert) => void alerts.push(alert),
  };
  const run: HostRun = createHostRun({
    options,
    screen,
    socket: join(at.directory, "0000000a.sock"),
    onIdle() {},
    onBroken: broken.resolve,
  });
  const store = openTaskStore(at);
  let hasFinished = false;

  async function finish(ending: "left" | "stopped") {
    hasFinished = true;
    await run.finish(ending);
  }
  finishing = async () => {
    if (!hasFinished) await finish("stopped");
  };

  const quiet = () => until(() => (run.isBusy() ? undefined : true));

  return {
    run,
    store,
    clock,
    alerts,
    summaries,
    heard,
    finish,
    quiet,
    home: at,
    broken: broken.promise,
    watch: () => void screen.take(peer, async () => {}, { kind: "claimed", session: "", becomesCurrent: false }),
    unwatch: () => screen.release(peer),
    claim: () =>
      run.claim({
        kind: "start",
        place: "folder",
        session: { kind: "new" },
        offersWaysOut: false,
        measures: "turns",
        person: true,
      }),
    open: ({ asJob = false, chosen = MODEL } = {}) => run.open({ kind: "open", model: chosen, announce: false, asJob }),
    background: (pending?: string, draft = "") => run.background({ kind: "background", draft, pending }),
    see: async () => run.seen((await newestEntry(run.conversation()))!),
    async say(text: string) {
      await run.conversation().submit({ text, delivery: "prompt" });
      await quiet();
    },
    async question(said: string) {
      return until(async () =>
        (await run.conversation().questions()).find((each) => each.kind === "choice" && each.question === said),
      );
    },
    answer: (id: number) => run.conversation().answer(id, { kind: "chosen", labels: ["Yes"] }),
  };
}

async function opened(options: { settings?: object; asJob?: boolean } = {}) {
  const host = await hosted(options);
  await host.claim();
  await host.open(options);
  return host;
}

const states = (alerts: Alert[]) => alerts.map(({ line }) => line.split(" · ")[0]);

test("a question that waits alerts once, and the next question alerts again", async () => {
  const host = await opened();
  await host.background("ask");
  const first = await host.question("Question 1?");
  await until(() => host.alerts[0]);
  host.run.sayAsking();
  host.run.sayAsking();
  await host.answer(first.id);
  await host.question("Question 2?");
  await until(() => host.alerts[1]);

  await host.finish("stopped");

  expect(states(host.alerts)).toEqual(["Waits for you", "Waits for you"]);
});

test("a question alerts only when no screen is taken any more", async () => {
  const host = await opened();
  host.watch();
  await host.background("ask");
  await until(() => host.run.isAsking() || undefined);
  host.run.sayAsking();
  host.unwatch();

  host.run.sayAsking();
  host.run.sayAsking();
  await until(() => host.alerts[0]);
  await host.finish("stopped");

  expect(states(host.alerts)).toEqual(["Waits for you"]);
});

test("a task whose record is gone alerts by its number and the folder of the run", async () => {
  const host = await opened();
  host.watch();
  await host.background("ask");
  await until(() => host.run.isAsking() || undefined);
  await rm(join(host.home.directory, "_tasks", "1.json"));
  host.unwatch();

  host.run.sayAsking();
  await until(() => host.alerts[0]);
  await host.finish("stopped");

  expect(host.alerts[0]!.title).toBe("Task 1");
  expect(host.alerts[0]!.line).toMatch(/^Waits for you · \S+$/);
});

test("a question does not alert while a screen is taken", async () => {
  const host = await opened();
  host.watch();
  await host.background("ask");
  await until(() => host.run.isAsking() || undefined);
  host.run.sayAsking();

  await host.finish("stopped");

  expect(host.alerts).toEqual([]);
});

test("a task that only waits for its schedule says so once", async () => {
  const host = await opened();
  await host.background("plan");
  await host.quiet();
  await until(() => host.alerts[0]);

  await host.say("more");
  await host.finish("stopped");

  expect(states(host.alerts)).toEqual(["Waits for its next schedule"]);
});

test("a task whose wait for the schedule was watched does not say it later", async () => {
  const host = await opened();
  host.watch();
  await host.background("plan");
  await host.quiet();
  await host.see();
  host.unwatch();
  host.run.sayWaiting();

  await host.say("more");
  await host.finish("stopped");

  expect(host.alerts).toEqual([]);
});

test("a screen that left before it saw the answer is told that the task waits", async () => {
  const host = await opened();
  host.watch();
  await host.background("plan");
  await host.quiet();
  host.unwatch();

  host.run.sayWaiting();
  host.run.sayWaiting();
  await until(() => host.alerts[0]);
  await host.finish("stopped");

  expect(states(host.alerts)).toEqual(["Waits for its next schedule"]);
});

test("a run sent away while it only waits for its schedule does not say that it waits", async () => {
  const host = await opened();
  await host.run.conversation().startSchedules();
  await host.say("plan");

  await host.background();
  await host.say("more");
  await host.finish("stopped");

  expect(host.alerts).toEqual([]);
});

test.each([
  ["go", "finished", "Finished"],
  ["fail", "failed", "Failed"],
])("a task that nobody watched says at its end that %s %s, and stays unseen", async (prompt, how, state) => {
  const host = await opened();
  await host.background(prompt);
  await host.quiet();

  await host.finish("left");

  expect(host.alerts.map(({ title }) => title)).toEqual([prompt]);
  expect(states(host.alerts)).toEqual([state]);
  expect(host.store.read(1)?.end).toMatchObject({ kind: how });
  expect(host.store.isSeen(1)).toBe(false);
});

test("a stopped task does not alert and is marked as seen", async () => {
  const host = await opened();
  await host.background("go");
  await host.quiet();

  await host.finish("stopped");

  expect(host.alerts).toEqual([]);
  expect(host.store.read(1)?.end).toMatchObject({ kind: "stopped" });
  expect(host.store.isSeen(1)).toBe(true);
});

test("a task that was watched to its end does not alert and is marked as seen", async () => {
  const host = await opened();
  host.watch();
  await host.background("go");
  await host.quiet();
  await host.see();
  host.unwatch();

  await host.finish("left");

  expect(host.alerts).toEqual([]);
  expect(host.store.read(1)?.end).toMatchObject({ kind: "finished" });
  expect(host.store.isSeen(1)).toBe(true);
});

test("a screen that left before it saw the end does not silence the task", async () => {
  const host = await opened();
  host.watch();
  await host.background("go");
  await host.quiet();
  host.unwatch();

  await host.finish("left");

  expect(states(host.alerts)).toEqual(["Finished"]);
  expect(host.store.isSeen(1)).toBe(false);
});

test("an end that the screen saw does not silence the next run", async () => {
  const host = await opened();
  host.watch();
  await host.background("go");
  await host.quiet();
  await host.see();
  host.unwatch();

  await host.say("more");
  await host.finish("left");

  expect(states(host.alerts)).toEqual(["Finished"]);
});

test("a late word about an earlier end does not count for the run that goes on", async () => {
  const host = await opened();
  host.watch();
  await host.background("go");
  await host.quiet();
  const earlier = (await newestEntry(host.run.conversation()))!;

  await host.run.conversation().submit({ text: "more", delivery: "prompt" });
  host.run.seen(earlier);
  host.unwatch();
  await host.quiet();
  await host.finish("left");

  expect(states(host.alerts)).toEqual(["Finished"]);
  expect(host.store.isSeen(1)).toBe(false);
});

test("the task is ended also when a step before it throws", async () => {
  const host = await opened();
  await host.background("go");
  await host.quiet();
  host.run.conversation().pauseSchedules = async () => {
    throw new Error("cannot pause");
  };

  await expect(host.finish("left")).rejects.toThrow("cannot pause");

  expect(host.store.read(1)?.end).toMatchObject({ kind: "finished" });
  expect(states(host.alerts)).toEqual(["Finished"]);
  await host.run.close();
});

async function compactsWhileNobodyWatches() {
  const host = await opened({ settings: { compactWhenIdle: 20_000 } });
  for (let turn = 1; turn <= 2; turn++) await host.say(LONG);
  await host.background(LONG);
  await host.quiet();
  await host.clock.alarmSet();
  return host;
}

test("a compaction while nobody watches is handed to the next screen once", async () => {
  const host = await compactsWhileNobodyWatches();
  host.clock.pass(BEFORE_THE_CACHE_EXPIRES_MS);
  await until(() => host.summaries[0]);

  const compacted = await until(() => host.run.opening().compacted);

  expect(compacted).toMatchObject({ kind: "compacted", reason: "idle" });
  expect(host.run.opening().compacted).toBeUndefined();
});

test("a screen that attaches stops the compaction that waits", async () => {
  const host = await compactsWhileNobodyWatches();
  host.watch();

  host.run.opening();

  await until(() => (host.clock.alarmCount() === 0 ? true : undefined), 1000);
});

test("the draft of the screen that left is handed to the next screen once", async () => {
  const host = await opened();
  await host.background(undefined, "half a thought");

  const first = host.run.opening();
  const second = host.run.opening();

  expect(first).toMatchObject({ kind: "opened", model: MODEL, draft: { text: "half a thought", isRunning: false } });
  expect(second.draft).toBeUndefined();
});

test("a run that is not a task yet can open again with another model", async () => {
  const host = await opened();

  await host.open({ chosen: OTHER });

  expect(host.run.opening().model).toEqual(OTHER);
});

test.each([
  ["address of the host", (session: string) => join(session, "host")],
  ["current session", (session: string) => join(dirname(session), "current")],
])("an agent is closed when the %s cannot be saved", async (_, fileOf) => {
  const host = await hosted();
  const { session } = await host.claim();
  await mkdir(fileOf(session), { recursive: true });
  const closed: string[] = [];
  const open = agents.openAgent;
  using _opening = spyOn(agents, "openAgent").mockImplementation(async (...asked) => {
    const agent = await open(...asked);
    const close = () => agent[Symbol.asyncDispose]();
    const failingClose = async () => {
      await close();
      closed.push(asked[0].session);
      throw new Error("close failed");
    };
    return { ...agent, [Symbol.asyncDispose]: failingClose };
  });

  await expect(host.open()).rejects.toThrow(/EISDIR|ENOTEMPTY|EEXIST/);

  expect(closed).toEqual([session]);
});

test("a task refuses to open with another model", async () => {
  const host = await opened();
  await host.background("go");

  await expect(host.open({ chosen: OTHER })).rejects.toThrow("This task keeps its model");

  expect(host.run.opening().model).toEqual(MODEL);
});

test("a request before the start is refused", async () => {
  const host = await hosted();
  const refused = "This task has not started yet";

  await expect(host.open()).rejects.toThrow(refused);
  await expect(host.background("go")).rejects.toThrow(refused);
  expect(() => host.run.conversation()).toThrow(refused);
  expect(() => host.run.watches()).toThrow(refused);
  expect(() => host.run.opening()).toThrow(refused);
});

test("a second background request keeps the same task", async () => {
  const host = await opened();
  const first = await host.background("go");

  const second = await host.background();

  expect(second).toEqual(first);
  expect(host.store.list()).toHaveLength(1);
});

async function repositoryThatCannotBeCopied() {
  git(folder, "init", "--quiet");
  git(folder, "config", "core.worktree", folder);
  await writeFile(join(folder, "a.txt"), "a\n");
}

test("a job whose copy cannot be made goes on in the folder", async () => {
  await repositoryThatCannotBeCopied();
  const host = await opened({ asJob: true });

  const became = await host.background("go");
  await until(() => host.heard[0]);
  await host.quiet();
  await host.finish("left");

  expect(became).toEqual({ task: 1, worksIn: "copy" });
  expect(host.heard).toEqual(["go"]);
  expect(host.store.read(1)?.delivery?.note).toStartWith("No copy was made, so the task works in this folder: ");
  expect(host.store.read(1)?.end).toMatchObject({ kind: "finished" });
});

test("a job whose reopening in the folder fails ends as failed with the reason", async () => {
  await repositoryThatCannotBeCopied();
  const host = await opened({ asJob: true });
  await writeFile(host.home.machinesFile, "not json");

  await host.background("go");
  await host.broken;
  await host.finish("left");

  expect(host.heard).toEqual([]);
  expect(host.store.read(1)?.end).toMatchObject({ kind: "failed", reason: expect.stringContaining("machines.json") });
  expect(states(host.alerts)).toEqual(["Failed"]);
});

test("a job whose prompt cannot be sent to its copy ends as failed with the reason", async () => {
  git(folder, "init", "--quiet");
  const host = await opened({ asJob: true });
  host.run.conversation().submit = async () => {
    throw new Error("cannot send");
  };

  await host.background("go");
  await host.broken;
  await host.finish("left");

  expect(host.store.read(1)?.end).toMatchObject({ kind: "failed", reason: "cannot send" });
  expect(states(host.alerts)).toEqual(["Failed"]);
});
