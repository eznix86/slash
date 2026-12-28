import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import { calling, handOver, isSubagent, type Request, textOf } from "~test/support/subagents.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

setDefaultTimeout(30_000);

const REMINDED = "still in doing";
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const read = () => calling(["read", { path: "nothing" }]);
const answer = () => fauxAssistantMessage("Done.");
const listing = () => calling(["todos", {}]);
const failing = () => calling(["todos", { update: [{ id: 99, state: "done" }] }]);
const starting = (state: "open" | "doing") => () =>
  calling(["todos", { add: ["write the test"], update: [{ id: 1, state }] }]);
const reads = (count: number) => Array.from({ length: count }, () => read);

type Step = (request: Request) => ReturnType<typeof fauxAssistantMessage>;

async function chat(steps: Step[], child: Step[] = []) {
  const directory = await mkdtemp(join(tmpdir(), "todo-reminder-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const { faux, models } = fauxModels({ id: "model" });
  const requests: Request["messages"][] = [];
  const childRequests: Request["messages"][] = [];
  const respond: FauxResponseFactory = (request) => {
    const [heard, script] = isSubagent(request) ? [childRequests, child] : [requests, steps];
    heard.push(structuredClone(request.messages));
    return (script[heard.length - 1] ?? answer)(request);
  };
  faux.setResponses(Array.from({ length: 80 }, () => respond));
  const agent = await openAgent(fauxAgentOptions(directory, models), context);
  cleanups.push(() => agent[Symbol.asyncDispose]());
  const conversation = conversationWith(agent);
  return {
    directory,
    agent,
    requests,
    childRequests,
    async say(text: string) {
      await conversation.settled(await conversation.submit({ text, delivery: "prompt" }));
      await conversation.waitUntilIdle();
    },
  };
}

const lastText = (messages: Request["messages"]) => {
  const last = messages.at(-1)!;
  return last.role === "user" ? textOf(last.content) : "";
};

const reminded = (requests: Request["messages"][]) =>
  requests.flatMap((messages, at) => (lastText(messages).includes(REMINDED) ? [at] : []));

test("an item in doing is named after 5 silent answers, again after 15, and not between", async () => {
  const it = await chat([starting("doing"), ...reads(17)]);
  await it.say("go");
  expect(reminded(it.requests)).toEqual([6, 16]);
  expect(lastText(it.requests[6]!)).toBe(
    "[A message from the program, not from the user]\n" +
      "These todo items are still in doing:\n" +
      "1 doing write the test\n" +
      "Mark each finished one done now with the todos tool. If none is finished, go on with your work.",
  );
});

test("a todos call starts the count again, also one that fails", async () => {
  const it = await chat([starting("doing"), ...reads(3), listing, ...reads(3), failing, ...reads(6)]);
  await it.say("go");
  expect(reminded(it.requests)).toEqual([14]);
});

test("each run counts from its own start", async () => {
  const it = await chat([starting("doing"), ...reads(2), answer, ...reads(6)]);
  await it.say("go");
  await it.say("more");
  expect(reminded(it.requests)).toEqual([9]);
});

test("open items alone cause no reminder", async () => {
  const it = await chat([starting("open"), ...reads(7)]);
  await it.say("go");
  expect(reminded(it.requests)).toEqual([]);
});

test("a subagent is not reminded", async () => {
  const delegate = () => handOver({ task: "look around" });
  const it = await chat([starting("doing"), delegate], reads(7));
  await it.say("go");
  expect(it.childRequests).toHaveLength(8);
  expect(reminded(it.childRequests)).toEqual([]);
});

test("the reminder is one more message at the end, and the session does not keep it", async () => {
  const it = await chat([starting("doing"), ...reads(7)]);
  await it.say("go");
  const [before, at, after] = [it.requests[5]!, it.requests[6]!, it.requests[7]!];
  expect(at.slice(0, before.length)).toEqual(before);
  expect(after.slice(0, at.length - 1)).toEqual(at.slice(0, -1));
  expect(JSON.stringify(after)).not.toContain(REMINDED);
  const session = join(it.directory, "session");
  const files = await readdir(session, { recursive: true, withFileTypes: true });
  const saved = await Promise.all(
    files.filter((file) => file.isFile()).map((file) => readFile(join(file.parentPath, file.name), "utf8")),
  );
  expect(saved.join("")).toContain("write the test");
  expect(saved.join("")).not.toContain(REMINDED);
});

test("a retried request gets the same reminder", async () => {
  const busy = () => fauxAssistantMessage([], { stopReason: "error", errorMessage: "overloaded_error" });
  const it = await chat([starting("doing"), ...reads(5), busy]);
  await it.say("go");
  expect(reminded(it.requests)).toEqual([6, 7]);
  expect(lastText(it.requests[7]!)).toBe(lastText(it.requests[6]!));
});

test("a todo list that cannot be read does not stop the run", async () => {
  const damaged = () => {
    Bun.spawnSync(["sh", "-c", 'echo "{" > "$1"', "sh", join(it.directory, "todos.json")]);
    return read();
  };
  const it = await chat([starting("doing"), ...reads(4), damaged]);
  await it.say("go");
  expect(it.requests).toHaveLength(7);
  expect(reminded(it.requests)).toEqual([]);
  expect((await it.agent.root.context(context)).entries.at(-1)?.model?.[0]).toMatchObject({ stopReason: "stop" });
});
