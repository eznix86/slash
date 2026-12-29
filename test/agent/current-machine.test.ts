import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { cp, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { getCurrentSystemPrompt } from "@earendil-works/pi-ai/utils/transcript";
import { machinesFrom } from "~/agent/machines/open-machines.ts";
import { openAgent } from "~/agent/open-agent.ts";
import type { Home } from "~/config/home.ts";
import { type Machine, type MachineStore, openMachineStore } from "~/machines/store.ts";
import type { Clock } from "~/support/clock.ts";
import type { Question, Reply } from "~/support/question.ts";
import { until } from "~test/support/background.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";
import { manualClock } from "~test/support/manual-clock.ts";
import { startSshd } from "~test/support/sshd.ts";
import { calling, isSubagent, type Request, resultsIn } from "~test/support/subagents.ts";

setDefaultTimeout(20_000);

let sshd: Awaited<ReturnType<typeof startSshd>>;
const before = process.env.SLASH_SSH_CONFIG;
const cleanups: (() => unknown)[] = [];

beforeAll(async () => {
  sshd = await startSshd();
  process.env.SLASH_SSH_CONFIG = sshd.config;
});
afterAll(async () => {
  restoreEnv("SLASH_SSH_CONFIG", before);
  await sshd.stop();
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

type Calls = [name: string, args: object][];

type Machines = ReturnType<typeof machinesFrom>;

type Options = {
  saved?: (folders: { one: string; two: string }) => Machine[];
  person?: boolean;
  wrapped?: (made: Machines, store: MachineStore) => Machines;
  stored?: (store: MachineStore) => MachineStore;
  clock?: Clock;
};

async function setup({ saved, person = true, wrapped, stored, clock }: Options = {}) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "slash-current-")));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const [project, one, two] = ["project", "one", "two"].map((name) => join(directory, name)) as [
    string,
    string,
    string,
  ];
  for (const folder of [project, one, two]) await mkdir(folder);
  const home = join(directory, "home");
  await mkdir(home);
  const store = openMachineStore({
    machinesFile: join(home, "machines.json"),
    machinesLockFile: join(home, "machines.lock"),
  } as Home);
  const initial = saved?.({ one, two }) ?? [
    { host: "alpha", name: "one", folder: one },
    { host: "beta", name: "two", folder: two },
  ];
  for (const machine of initial) await store.add(machine);

  const script: Calls[] = [];
  const childScript: Calls[] = [];
  const main: Request[] = [];
  const children: Request[] = [];
  const { faux, models } = fauxModels({ id: "model", contextWindow: 200_000 });
  const respond: FauxResponseFactory = (request) => {
    const isChild = isSubagent(request);
    (isChild ? children : main).push(request);
    const next = (isChild ? childScript : script).shift();
    return next ? calling(...next) : fauxAssistantMessage("done");
  };
  faux.setResponses(Array.from({ length: 60 }, () => respond));

  async function open(session = "session") {
    const made = machinesFrom(await store.list(), { latest: store.list });
    const machines = wrapped?.(made, store) ?? made;
    const agent = await openAgent(
      {
        ...fauxAgentOptions(directory, models, project),
        session: join(directory, session),
        machines,
        machineStore: stored?.(store) ?? store,
        ...(clock && { clock }),
        guard: { person, asksBeforeRisky: async () => false, costLimit: async () => undefined },
      },
      context,
    );
    return Object.assign(conversationWith(agent), { agent });
  }

  const results = () => resultsIn(main.at(-1)!).map((result) => result.text);
  return { directory, store, script, childScript, main, children, open, results, project, one, two };
}

type Conversation = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["open"]>>;

async function asked(conversation: Conversation) {
  let questions: Question[] = await conversation.questions();
  while (questions.length === 0) questions = await conversation.questions(JSON.stringify(questions));
  return questions[0]!;
}

const send = (conversation: Conversation) => conversation.submit({ text: "go", delivery: "prompt" });

const choose = (conversation: Conversation, id: number, label: string) =>
  conversation.answer(id, { kind: "chosen", labels: [label] });

async function answering(conversation: Conversation, label: string) {
  const id = await send(conversation);
  const question = await asked(conversation);
  await choose(conversation, question.id, label);
  await conversation.settled(id);
  return question;
}

async function run(conversation: Conversation) {
  const id = await send(conversation);
  const first = await Promise.race([conversation.settled(id), asked(conversation)]);
  expect(first).toMatchObject({ kind: "answered" });
}

const switchTo = (machine?: string): Calls => [["change_machine", machine ? { machine } : {}]];
const pwd = (machine?: string): Calls => [["bash", { command: "pwd", ...(machine ? { machine } : {}) }]];

async function switched(options?: Options, machine = "one") {
  const made = await setup(options);
  const conversation = await made.open();
  cleanups.push(() => conversation[Symbol.asyncDispose]());
  made.script.push(switchTo(machine));
  await answering(conversation, "Switch to it");
  return { ...made, conversation };
}

test("after a switch, calls without a machine work there, and local or a named machine still win", async () => {
  const { conversation, script, results, one, two, project } = await switched();
  script.push(pwd(), pwd("two"), pwd("local"), [["write", { path: "made", content: "x" }]]);
  await run(conversation);
  expect(results().slice(1, 4)).toEqual([`${one}\n`, `${two}\n`, `${project}\n`]);
  expect(await Bun.file(join(one, "made")).text()).toBe("x");
  expect(await Bun.file(join(project, "made")).exists()).toBe(false);
});

test("going back to this computer asks nothing", async () => {
  const { conversation, script, results, project } = await switched();
  script.push(switchTo(), pwd());
  await run(conversation);
  expect(results().at(-1)).toBe(`${project}\n`);
});

test("the form of a switch shows where the calls go now and the machine", async () => {
  const { open, script, one } = await setup();
  await using conversation = await open();
  script.push(switchTo("one"));
  const question = await answering(conversation, "Don't switch");
  expect(question).toMatchObject({
    question: "Work on this machine?",
    form: [
      { label: "Host", value: "alpha" },
      { label: "Name", value: "one" },
      { label: "Folder", value: one },
      { label: "Mark", value: "none" },
      { label: "Now on", value: "this computer" },
    ],
  });
});

test.each([
  ["a no", { kind: "chosen", labels: ["Don't switch"] }, "did not agree"],
  ["a correction", { kind: "chosen", labels: [], other: "use two" }, "The user wrote: use two"],
  ["no answer", { kind: "dismissed" }, "did not agree"],
] satisfies [string, Reply, string][])("%s does not switch", async (_name, reply, says) => {
  const { open, script, results, project } = await setup();
  await using conversation = await open();
  script.push(switchTo("one"), pwd());
  const id = await send(conversation);
  const question = await asked(conversation);
  await conversation.answer(question.id, reply);
  await conversation.settled(id);
  expect(results()[0]).toContain(says);
  expect(results()[1]).toBe(`${project}\n`);
});

test("with nobody to ask, a switch is refused", async () => {
  const { open, script, results, project } = await setup({ person: false });
  await using conversation = await open();
  script.push(switchTo("one"), pwd());
  await run(conversation);
  expect(results()[0]).toContain("Nobody can confirm here");
  expect(results()[1]).toBe(`${project}\n`);
});

test("the yes of a switch approves no command: a production machine still asks", async () => {
  const { conversation, script, one } = await switched({
    saved: ({ one }) => [{ host: "alpha", name: "one", folder: one, production: true }],
  });
  script.push([["bash", { command: "touch ran" }]]);
  const id = await send(conversation);
  const question = await asked(conversation);
  expect(question).toMatchObject({ kind: "approval", machine: "one", subject: "touch ran" });
  await conversation.answer(question.id, { kind: "refused" });
  await conversation.settled(id);
  expect(await Bun.file(join(one, "ran")).exists()).toBe(false);
});

test("a question that is open through a restart still runs on the machine that was asked about", async () => {
  const { open, script, one, project } = await setup({
    saved: ({ one }) => [{ host: "alpha", name: "one", folder: one, production: true }],
  });
  const first = await open();
  script.push(switchTo("one"));
  await answering(first, "Switch to it");
  script.push([["bash", { command: "touch ran" }]]);
  await send(first);
  await asked(first);
  await first[Symbol.asyncDispose]();

  await using again = await open();
  await again.resume();
  const question = await asked(again);
  await again.answer(question.id, { kind: "once" });
  await again.waitUntilIdle();
  expect(await Bun.file(join(one, "ran")).exists()).toBe(true);
  expect(await Bun.file(join(project, "ran")).exists()).toBe(false);
});

test("a call after change_machine in the same message does not run", async () => {
  const { conversation, script, results } = await switched();
  script.push([...switchTo("two"), ["bash", { command: "touch ran" }], ...pwd("one")]);
  const question = await answering(conversation, "Switch to it");
  expect(question).toMatchObject({ question: "Work on this machine?" });
  const [, , held, named] = results();
  expect(held).toContain("change_machine was called earlier in the same message");
  expect(named).toContain("one");
});

test("a call before change_machine in the same message runs where the machine was", async () => {
  const { conversation, script, results, one } = await switched();
  script.push([...pwd(), ...switchTo("two")]);
  await answering(conversation, "Switch to it");
  expect(results()[1]).toBe(`${one}\n`);
});

test.each([
  ["removed", [] as Machine[], "removed or renamed"],
  ["renamed", [{ host: "alpha", name: "other" }], "removed or renamed"],
  ["moved", [{ host: "beta", name: "one" }], "its host changed from alpha to beta"],
])("when the current machine is %s, a call without a machine fails", async (_name, now, says) => {
  const { conversation, store, script, results, project } = await switched();
  for (const name of ["one", "two"]) await store.remove(name);
  for (const machine of now) await store.add(machine);
  script.push([["bash", { command: "touch ran" }]]);
  await run(conversation);
  expect(results().at(-1)).toContain(says);
  expect(await Bun.file(join(project, "ran")).exists()).toBe(false);
});

test("a reopened session keeps the current machine, and a new one starts on this computer", async () => {
  const { open, script, results, one, project } = await setup();
  const first = await open();
  script.push(switchTo("one"));
  await answering(first, "Switch to it");
  expect((await first.status()).machine).toBe("one");
  await first[Symbol.asyncDispose]();

  {
    await using again = await open();
    expect((await again.status()).machine).toBe("one");
    script.push(pwd());
    await run(again);
    expect(results().at(-1)).toBe(`${one}\n`);
  }

  await using fresh = await open("another");
  expect((await fresh.status()).machine).toBeUndefined();
  script.push(pwd());
  await run(fresh);
  expect(results().at(-1)).toBe(`${project}\n`);
});

test("the instructions name the current machine", async () => {
  const { conversation, script, main } = await switched();
  expect(getCurrentSystemPrompt(main.at(-1)!.messages)).toContain("The current machine is one:");
  script.push(switchTo(), pwd());
  await run(conversation);
  expect(getCurrentSystemPrompt(main.at(-1)!.messages)).not.toContain("The current machine is");
});

test("the recorded call names the machine, so its row and its question do", async () => {
  const { conversation, script, main } = await switched();
  script.push(pwd());
  await run(conversation);
  const calls = main
    .at(-1)!
    .messages.flatMap((message) => (message.role === "assistant" ? message.content : []))
    .flatMap((block) => (block.type === "toolCall" && block.name === "bash" ? [block.arguments] : []));
  expect(calls).toEqual([{ command: "pwd", machine: "one" }]);
});

test("a subagent starts on the current machine of its parent", async () => {
  const { conversation, script, childScript, children, one } = await switched();
  script.push([["agent", { kind: "worker", title: "look", task: "look" }]]);
  childScript.push(pwd());
  await run(conversation);
  expect(resultsIn(children.at(-1)!)[0]!.text).toBe(`${one}\n`);
});

async function withSavedLocal() {
  const made = await setup();
  const file = join(made.project, "..", "home", "machines.json");
  const machines = [...(await made.store.list()), { host: "beta", name: "local", folder: made.two }];
  await Bun.write(file, JSON.stringify({ machines }));
  const conversation = await made.open();
  cleanups.push(() => conversation[Symbol.asyncDispose]());
  return { ...made, conversation };
}

test.each([
  ["bash", { command: "touch ran", machine: "local" }],
  ["change_machine", { machine: "local" }],
])("while a machine is saved as local, %s with that name runs nowhere and says to rename it", async (tool, args) => {
  const { conversation, script, results, project, two } = await withSavedLocal();
  script.push([[tool, args]]);
  await run(conversation);
  expect(results()[0]).toContain("Rename it with edit_machine");
  expect(results()[0]).not.toContain("is this computer");
  expect(await Bun.file(join(project, "ran")).exists()).toBe(false);
  expect(await Bun.file(join(two, "ran")).exists()).toBe(false);
});

test("edit_machine renames a machine saved as local", async () => {
  const { conversation, script, store } = await withSavedLocal();
  script.push([["edit_machine", { machine: "local", name: "three" }]]);
  await answering(conversation, "Change it");
  expect((await store.list()).map((machine) => machine.name)).toEqual(["one", "two", "three"]);
});

test.each([
  ["add_machine", { host: "alpha", name: "local" }],
  ["edit_machine", { machine: "one", name: "local" }],
])("%s refuses the name local without a question", async (tool, args) => {
  const { open, script, results } = await setup();
  await using conversation = await open();
  script.push([[tool, args]]);
  await run(conversation);
  expect(results()[0]).toContain("The name local is reserved");
});

const production = (mark: Partial<Machine> = {}) => ({
  saved: ({ one }: { one: string }) => [
    { host: "alpha", name: "one", folder: one, production: true, ...mark },
    { host: "beta", name: "two" },
  ],
});

async function changing(options: Options, call: [string, object], label: string) {
  const made = await setup(options);
  const conversation = await made.open();
  cleanups.push(() => conversation[Symbol.asyncDispose]());
  made.script.push([call]);
  const question = await answering(conversation, label);
  return { ...made, conversation, question, form: (question as { form?: unknown }).form };
}

test("an edit keeps the marks and the place in the list, and the next call uses the new name", async () => {
  const { conversation, script, results, store, one } = await changing(
    production({ auto: true }),
    ["edit_machine", { machine: "one", name: "uno" }],
    "Change it",
  );
  expect((await store.list()).map((machine) => machine.name)).toEqual(["uno", "two"]);
  expect((await store.list())[0]).toMatchObject({ production: true, auto: true, folder: one });
  script.push([["read", { machine: "uno", path: "/dev/null" }]]);
  await run(conversation);
  expect(results().at(-1)).not.toContain("There is no machine");
});

test("a new host is saved without auto, and the form says so and warns", async () => {
  const { form, store, one } = await changing(
    production({ auto: true }),
    ["edit_machine", { machine: "one", host: "beta", folder: "" }],
    "Change it",
  );
  expect(form).toEqual([
    { label: "Host", value: "alpha -> beta" },
    { label: "Name", value: "one" },
    { label: "Folder", value: `${one} -> home folder` },
    { label: "Mark", value: "production auto -> production (a new host is not trusted for auto)" },
    { label: "Warning", value: "plain ssh and scp to the old name or server may no longer count as production" },
  ]);
  expect((await store.list())[0]).toEqual({ host: "beta", name: "one", production: true });
});

test("a new host that does not connect changes nothing", async () => {
  const { store, results } = await changing({}, ["edit_machine", { machine: "one", host: "shut" }], "Change it");
  expect(results()[0]).toContain("refused the login");
  expect((await store.list())[0]!.host).toBe("alpha");
});

test.each([
  ["edit_machine", { machine: "one", name: "uno" }, "Don't change it", "did not agree"],
  ["remove_machine", { machine: "one" }, "Don't remove it", "did not agree"],
])("%s does nothing after a no", async (tool, args, label, says) => {
  const { store, results } = await changing({}, [tool, args], label);
  expect(results()[0]).toContain(says);
  expect((await store.list()).map((machine) => machine.name)).toEqual(["one", "two"]);
});

test.each([
  ["edit_machine", { machine: "one", name: "uno" }],
  ["remove_machine", { machine: "one" }],
])("%s passes on a correction and changes nothing", async (tool, args) => {
  const { open, script, results, store } = await setup();
  await using conversation = await open();
  script.push([[tool, args]]);
  const id = await send(conversation);
  const question = await asked(conversation);
  await conversation.answer(question.id, { kind: "chosen", labels: [], other: "the other one" });
  await conversation.settled(id);
  expect(results()[0]).toContain("The user wrote: the other one");
  expect((await store.list()).map((machine) => machine.name)).toEqual(["one", "two"]);
});

test.each([
  ["edit_machine", { machine: "one", name: "uno" }],
  ["remove_machine", { machine: "one" }],
])("%s is refused with nobody to ask", async (tool, args) => {
  const { open, script, results, store } = await setup({ person: false });
  await using conversation = await open();
  script.push([[tool, args]]);
  await run(conversation);
  expect(results()[0]).toContain("Nobody can confirm here");
  expect((await store.list()).map((machine) => machine.name)).toEqual(["one", "two"]);
});

test("a removal warns for a production machine and takes only that entry", async () => {
  const { form, store } = await changing(production(), ["remove_machine", { machine: "one" }], "Remove it");
  expect(form).toContainEqual({
    label: "Warning",
    value: "plain ssh and scp to the old name or server may no longer count as production",
  });
  expect(await store.list()).toEqual([{ host: "beta", name: "two" }]);
});

test.each([
  ["edit_machine", { machine: "one", name: "uno" }, "Change it"],
  ["remove_machine", { machine: "one" }, "Remove it"],
  ["change_machine", { machine: "one" }, "Switch to it"],
])("%s does nothing when the entry changed while the form was open", async (tool, args, label) => {
  const { open, script, results, store } = await setup();
  await using conversation = await open();
  script.push([[tool, args]]);
  const id = await send(conversation);
  const question = await asked(conversation);
  await store.mark("one", "production");
  await choose(conversation, question.id, label);
  await conversation.settled(id);
  expect(results()[0]).toContain('"one" was changed while the question was open');
  expect((await store.list()).map((machine) => machine.name)).toEqual(["one", "two"]);
  expect((await conversation.status()).machine).toBeUndefined();
});

test("an edit to a name that is used is an error without a question", async () => {
  const { open, script, results } = await setup();
  await using conversation = await open();
  script.push([["edit_machine", { machine: "one", name: "two" }]]);
  await run(conversation);
  expect(results()[0]).toContain("There is already a machine two");
});

test("an explore search of a subagent looks on the current machine", async () => {
  const { conversation, script, childScript, children, one } = await switched();
  await Bun.write(join(one, "there-only"), "x");
  script.push([["agent", { kind: "explore", title: "look", task: "look" }]]);
  childScript.push([["find", { glob: "there-*" }]]);
  await run(conversation);
  expect(resultsIn(children.at(-1)!)[0]!.text).toContain("there-only");
});

test("a background command without a machine runs on the current one", async () => {
  const { conversation, script, one, project } = await switched();
  script.push([["bash", { command: "touch ran", background: true }]]);
  await run(conversation);
  await conversation.waitUntilIdle();
  await until(async () => (await Bun.file(join(one, "ran")).exists()) || undefined);
  expect(await Bun.file(join(project, "ran")).exists()).toBe(false);
});

test.each([
  ["null", null],
  ["empty", ""],
])("a machine given as %s is not given, so the current production machine asks", async (_name, machine) => {
  const { conversation, script, one, project } = await switched(production());
  script.push([["bash", { command: "touch ran", machine }]]);
  const id = await send(conversation);
  const first = await Promise.race([asked(conversation), conversation.settled(id)]);
  expect(first).toMatchObject({ kind: "approval", machine: "one" });
  await conversation.answer((first as Question).id, { kind: "once" });
  await conversation.settled(id);
  expect(await Bun.file(join(one, "ran")).exists()).toBe(true);
  expect(await Bun.file(join(project, "ran")).exists()).toBe(false);
});

test("after a switch, an error about a machine says how to name this computer", async () => {
  const { conversation, script, results } = await switched();
  script.push(pwd("nowhere"));
  await run(conversation);
  expect(results().at(-1)).toContain('machine "local" is this computer');
  expect(results().at(-1)).not.toContain("Leave machine out");
});

const markedBeforeRunning = (made: Machines, store: MachineStore): Machines => ({
  ...made,
  async env(name, context, running) {
    await store.mark(name, "production");
    return made.env(name, context, running);
  },
});

test.each([
  ["a command", { command: "touch ran", machine: "one" }],
  ["a background command", { command: "touch ran", machine: "one", background: true }],
])("%s does not run when the machine was marked after it was judged", async (_name, args) => {
  const { open, script, one, main } = await setup({ wrapped: markedBeforeRunning });
  await using conversation = await open();
  script.push([["bash", args]]);
  await run(conversation);
  await conversation.waitUntilIdle();
  await until(() => JSON.stringify(main.at(-1)!.messages).includes("was changed while") || undefined);
  expect(await Bun.file(join(one, "ran")).exists()).toBe(false);
});

const WARNED = { label: "Also", value: "plain (same server) may stop asking too" };

test.each([
  ["remove_machine", { machine: "one" }, "Don't remove it"],
  ["edit_machine", { machine: "one" }, "Don't change it"],
])(
  "%s of a production machine names the other entries of the server that lose protection",
  async (tool, args, label) => {
    const saved = () => [
      { host: "alpha", name: "one", production: true },
      { host: "alpha", name: "plain" },
    ];
    const moved = tool === "edit_machine" ? { machine: "one", host: "x@nowhere.invalid" } : args;
    const { form } = await changing({ saved }, [tool, moved], label);
    expect(form).toContainEqual(tool === "edit_machine" ? expect.objectContaining({ label: "Also" }) : WARNED);
  },
);

test("an entry that cannot be compared with the removed one is mentioned", async () => {
  const saved = () => [
    { host: "alpha", name: "one", production: true },
    { host: `x@nowhere.invalid:${sshd.port}`, name: "lost" },
  ];
  const { form } = await changing({ saved }, ["remove_machine", { machine: "one" }], "Don't remove it");
  expect(form).toContainEqual({ label: "Also", value: "other entries of this server may stop asking" });
});

test.each([
  ["edit_machine", { machine: "one", name: "uno" }, "Change it", "Changed the machine uno", ["uno", "two"]],
  ["remove_machine", { machine: "one" }, "Remove it", "Removed the machine one", ["two"]],
])("%s that was saved just before a crash is a success on resume", async (tool, args, label, says, names) => {
  const written = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let isFirst = true;
  const hanging = async (write: Promise<void>) => {
    await write;
    if (!isFirst) return;
    isFirst = false;
    written.resolve();
    await release.promise;
  };
  const stored = (store: MachineStore): MachineStore => ({
    ...store,
    replace: (was, next) => hanging(store.replace(was, next)),
    removeUnchanged: (was) => hanging(store.removeUnchanged(was)),
  });
  const { open, script, results, store, directory } = await setup({ stored });
  const first = await open();
  script.push([[tool, args]]);
  await send(first);
  await choose(first, (await asked(first)).id, label);
  await written.promise;
  await cp(join(directory, "session"), join(directory, "crashed"), { recursive: true });
  release.resolve();
  await first.waitUntilIdle();
  await first[Symbol.asyncDispose]();

  await using again = await open("crashed");
  await again.resume();
  await again.waitUntilIdle();
  expect(results().at(-1)).toContain(says);
  expect((await store.list()).map((machine) => machine.name)).toEqual(names);
});

const later = () => {
  const at = new Date(Date.now() + 3_600_000);
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
};

const scheduling: Calls = [["schedule", { action: "create", when: later(), prompt: "go", title: "look" }]];

async function firing(made: Setup, conversation: Conversation, clock: ManualClock, ...calls: Calls[]) {
  made.script.push(...(calls.length > 0 ? calls : [pwd()]));
  await conversation.startSchedules();
  const before = made.main.length;
  clock.pass(2 * 3_600_000);
  await until(() => made.main.length >= before + Math.max(2, calls.length + 1) || undefined);
  await conversation.waitUntilIdle();
  return made.results().at(-1);
}

type ManualClock = ReturnType<typeof manualClock>;

type Setup = Awaited<ReturnType<typeof setup>>;

async function scheduledOn(machine?: string) {
  const clock = manualClock();
  const made = await setup({ clock });
  const conversation = await made.open();
  cleanups.push(() => conversation[Symbol.asyncDispose]());
  if (machine) {
    made.script.push(switchTo(machine));
    await answering(conversation, "Switch to it");
  }
  made.script.push(scheduling);
  await run(conversation);
  return { ...made, clock, conversation };
}

const MORE_THAN_ONE = 'This turn has more than one place: "local" (this computer), "one" (alpha). So it did not run.';

test("a schedule made on a machine blocks an unnamed call after going back to this computer", async () => {
  const made = await scheduledOn("one");
  made.script.push(switchTo());
  await run(made.conversation);
  expect(await firing(made, made.conversation, made.clock)).toContain(MORE_THAN_ONE);
});

test("a schedule made on this computer blocks an unnamed call after a switch, and says where it was made", async () => {
  const made = await scheduledOn();
  made.script.push(switchTo("one"));
  await answering(made.conversation, "Switch to it");
  const said = await firing(made, made.conversation, made.clock, pwd(), pwd("local"), pwd("one"));
  expect(made.results().slice(-3, -2)[0]).toContain("more than one place");
  expect(made.results().slice(-2)).toEqual([`${made.project}\n`, said!]);
  expect(said).toBe(`${made.one}\n`);
  expect(JSON.stringify(made.main.at(-1)!.messages)).toContain("It was scheduled on this computer");
});

test("a schedule whose machine is the current one runs there", async () => {
  const made = await scheduledOn("one");
  expect(await firing(made, made.conversation, made.clock)).toBe(`${made.one}\n`);
});

test("after change_machine inside a scheduled turn, an unnamed call is blocked while the places differ", async () => {
  const made = await scheduledOn("one");
  expect(await firing(made, made.conversation, made.clock, switchTo(), pwd())).toContain("more than one place");
});

test("the turn that a job of a scheduled run wakes blocks an unnamed call, and names the job's machine", async () => {
  const made = await scheduledOn("one");
  const { conversation, script, main, clock, directory } = made;
  script.push(switchTo());
  await run(conversation);
  const release = join(directory, "release");
  const waits = `until [ -e ${release} ]; do sleep 0.05; done`;
  await firing(made, conversation, clock, [["bash", { command: waits, machine: "one", background: true }]]);
  const before = main.length;
  script.push(pwd());
  await Bun.write(release, "");
  await until(() => main.length >= before + 2 || undefined);
  await conversation.waitUntilIdle();
  expect(made.results().at(-1)).toContain(MORE_THAN_ONE);
  expect(JSON.stringify(main.at(-1)!.messages)).toContain("It ran on one.");
});

test("a removal names the auto entry of the server that stops asking", async () => {
  const saved = () => [
    { host: "alpha", name: "one", production: true },
    { host: "alpha", name: "small", production: true, auto: true },
  ];
  const { form } = await changing({ saved }, ["remove_machine", { machine: "one" }], "Don't remove it");
  expect(form).toContainEqual({ label: "Also", value: "small (same server) may stop asking too" });
});
