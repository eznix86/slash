import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import { followTranscript } from "~/agent/transcript/follow.ts";
import { memoryPauses } from "~/agent/web/pauses.ts";
import { SERVICE_IDS } from "~/agent/web/services/table.ts";
import { AGENT_TOOL } from "~/console/components/agent-progress.ts";
import { activityWords } from "~/console/components/agent-rows.ts";
import type { SearchRoute, ToolCall } from "~/console/components/tool-group.ts";
import { createJournal, recordingSurface } from "~/console/work/journal.ts";
import { patientForCard } from "~test/support/card-clock.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";
import { answerOf, serviceAt } from "~test/support/search.ts";
import { calling, handingOver, play, reportsResults, resultsIn } from "~test/support/subagents.ts";
import { fakeNetwork } from "~test/support/web.ts";

setDefaultTimeout(20_000);

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const NAMES: Record<string, string> = { exa: "Exa", parallel: "Parallel" };

async function until(seen: () => boolean) {
  while (!seen()) await Bun.sleep(10);
}

async function followed(respond: FauxResponseFactory, on = Object.keys(NAMES)) {
  const directory = await mkdtemp(join(tmpdir(), "pi-web-line-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const { faux, models } = fauxModels({ id: "model", contextWindow: 200_000 });
  faux.setResponses(Array.from({ length: 20 }, () => respond));
  await writeFile(join(directory, "auth.json"), "{}");
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const { network, sent } = fakeNetwork(async () => {
    const turn = sent.length - 1;
    await gates[turn]!.promise;
    return turn === 0 ? new Response("", { status: 429 }) : answerOf('{"results":[]}');
  });
  const search = {
    off: async () => SERVICE_IDS.filter((id) => !on.includes(id)),
    keyOf: async () => undefined,
    pauses: memoryPauses(patientForCard()),
  };
  const agent = await openAgent({ ...fauxAgentOptions(directory, models), network, search }, context);
  cleanups.push(() => agent[Symbol.asyncDispose]());

  const routes: SearchRoute[] = [];
  const calls: ToolCall[] = [];
  const activities: string[] = [];
  const surface = recordingSurface(createJournal());
  const terminal = {
    ...surface,
    tool: (call: ToolCall) => void calls.push(call),
    toolSearch: (_id: string, route: SearchRoute) => void routes.push(route),
    toolProgress(_id: string, progress: Parameters<typeof surface.toolProgress>[1]) {
      if (progress.kind !== "running" || progress.activity?.tool !== "web_search") return;
      activities.push(activityWords(progress.activity));
    },
  };
  const running = followTranscript({ conversation: conversationWith(agent), terminal }, async () => {
    const submission = await agent.root.submit({ type: "input", content: "go" }, context);
    await submission.wait(context);
  });
  const nameOf = (turn: number) => NAMES[serviceAt(sent[turn]!)]!;
  return { running, gates, sent, routes, calls, activities, nameOf };
}

const searching: FauxResponseFactory = (request) =>
  resultsIn(request).length === 0 ? calling(["web_search", { query: "bun" }]) : reportsResults(request);

test("the tool line names the service while it is asked, then the one that answered", async () => {
  const run = await followed(searching);

  await until(() => run.routes.some(({ subject }) => run.sent.length === 1 && subject === run.nameOf(0)));
  run.gates[0]!.resolve();
  await until(() => run.sent.length === 2 && run.routes.some(({ subject }) => subject === run.nameOf(1)));
  run.gates[1]!.resolve();
  await run.running;

  expect(run.nameOf(0)).not.toBe(run.nameOf(1));
  expect(run.calls.findLast((call) => call.name === "web_search")).toMatchObject({
    state: "done",
    subject: run.nameOf(1),
    tried: [`${run.nameOf(0)}: limit reached`],
  });
});

test("the row of a subagent names the service of its search", async () => {
  const run = await followed(play({ parent: handingOver({ kind: "explore", task: "look" }), child: searching }));
  const words = (turn: number) => `Searching the web · bun · ${run.nameOf(turn)}`;

  await until(() => run.sent.length === 1 && run.activities.includes(words(0)));
  run.gates[0]!.resolve();
  await until(() => run.sent.length === 2 && run.activities.includes(words(1)));
  run.gates[1]!.resolve();
  await run.running;

  expect(run.calls.some((call) => call.name === AGENT_TOOL && call.state === "done")).toBe(true);
});

test("a search that failed keeps every reason for the details, also with one service", async () => {
  const run = await followed(searching, ["exa"]);
  run.gates[0]!.resolve();
  await run.running;

  expect(run.calls.findLast((call) => call.name === "web_search")).toMatchObject({
    state: "failed",
    tried: ["Exa: limit reached"],
  });
});
