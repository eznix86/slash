import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@earendil-works/chord/context";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { recordUsage } from "@earendil-works/pi-durable";
import { openAgent } from "~/agent/open-agent.ts";
import { requestedModels, subagentDefault } from "~/agent/subagents/model.ts";
import { REPORT_CHARACTERS } from "~/agent/subagents/report.ts";
import { createSlots } from "~/agent/subagents/slots.ts";
import { openSettings } from "~/config/settings.ts";
import { openCatalog } from "~/models/catalog.ts";
import { FileCredentialStore } from "~/auth/credentials.ts";
import { until } from "~test/support/background.ts";
import {
  calling,
  handingOver,
  isSubagent,
  offeredTo,
  play,
  type Play,
  reportsResults,
  resultsIn,
  taskOf,
} from "~test/support/subagents.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

setDefaultTimeout(20_000);

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function agentPlaying(script: Play | FauxResponseFactory, { contextWindow = 200_000, otherWindow = 0 } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "pi-subagents-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const project = join(directory, "project");
  await mkdir(project);
  const { faux, models } = fauxModels(
    { id: "model", contextWindow },
    { id: "other", name: "Other One", contextWindow: otherWindow || contextWindow, reasoning: true },
  );
  const respond = typeof script === "function" ? script : play(script);
  faux.setResponses(Array.from({ length: 80 }, () => respond));
  const auth = join(directory, "auth.json");
  await writeFile(auth, JSON.stringify({ faux: { type: "api_key", key: "k" } }));
  const catalog = openCatalog([faux.provider], new FileCredentialStore(auth, join(directory, "auth.lock")));
  const settings = openSettings(join(directory, "settings.json"), join(directory, "settings.lock"));
  const agent = await openAgent(
    {
      ...fauxAgentOptions(directory, models, project),
      requestedModel: requestedModels({ catalog, settings }),
      subagentModel: subagentDefault({ settings, requested: requestedModels({ catalog, settings }) }),
    },
    context,
  );
  cleanups.push(() => agent[Symbol.asyncDispose]());
  const conversation = conversationWith(agent, contextWindow);

  async function ask(prompt = "go") {
    const submission = await agent.root.submit({ type: "input", content: prompt }, context);
    const settled = await submission.wait(context);
    const last = (await conversation.lastExchange())?.answer ?? "";
    return { settled, answer: last };
  }

  return { agent, conversation, project, settings, ask };
}

test("a subagent gets the task and the folder, not the talk, and its report is the result", async () => {
  const seen: string[] = [];
  const { ask, project } = await agentPlaying({
    parent: handingOver({ task: "find the callers" }),
    child: (request) => {
      seen.push(JSON.stringify(request.messages));
      return fauxAssistantMessage("two callers");
    },
  });
  await writeFile(join(project, "AGENTS.md"), "marker-from-the-home-file");

  expect(await ask()).toMatchObject({ answer: "two callers" });
  const [first] = seen;
  expect(first).toContain("find the callers");
  expect(first).toContain(`working in ${project}`);
  expect(first).toContain("marker-from-the-home-file");
  expect(first).not.toContain('"go"');
});

test.each([
  ["explore", ["read", "find", "grep", "web_search", "web_read"]],
  ["worker", ["read", "write", "edit", "bash", "web_search", "web_read"]],
] as const)("a %s subagent is offered %j and nothing else", async (kind, tools) => {
  let offered: string[] = [];
  const { ask } = await agentPlaying({
    parent: handingOver({ kind, task: "look" }),
    child: (request) => {
      offered = offeredTo(request);
      return fauxAssistantMessage("done");
    },
  });

  await ask();

  expect(offered).toEqual([...tools]);
});

test("the conversation itself keeps its tools and gets the agent tool, not the ones of explore", async () => {
  let offered: string[] = [];
  const { ask } = await agentPlaying((request) => {
    offered = offeredTo(request);
    return fauxAssistantMessage("done");
  });

  await ask();

  expect(offered).toEqual([
    ...["read", "write", "edit", "bash", "todos", "agent", "background", "schedule"],
    ...["web_search", "web_read", "terminal", "ask_user"],
  ]);
});

test.each([
  ["bash", { command: "touch made" }],
  ["write", { path: "made", content: "x" }],
  ["agent", { kind: "worker", title: "t", task: "t" }],
])("an explore subagent that calls %s is refused and nothing changes", async (name, args) => {
  const { ask, project } = await agentPlaying({
    parent: handingOver({ task: "try" }),
    child: (request) =>
      resultsIn(request).length === 0
        ? calling([name, args])
        : fauxAssistantMessage(resultsIn(request).map((result) => `${result.isError} ${result.text}`)[0]!),
  });

  const { answer } = await ask();

  expect(answer).toContain("true");
  expect(answer).toContain("not available");
  expect(await readdir(project)).not.toContain("made");
});

test("an explore subagent finds files and searches their lines", async () => {
  const { ask, project } = await agentPlaying({
    parent: handingOver({ task: "search" }),
    child: (request) =>
      resultsIn(request).length === 0
        ? calling(["find", { glob: "*.ts" }], ["grep", { pattern: "needle\\d" }], ["grep", { pattern: "nowhere" }])
        : reportsResults(request),
  });
  await Bun.write(join(project, "src/deep/one.ts"), "hay\nneedle1\n");
  await Bun.write(join(project, "node_modules/x/two.ts"), "needle2\n");
  await Bun.write(join(project, "bytes.bin"), "needle3\0");

  expect((await ask()).answer).toBe("src/deep/one.ts\nsrc/deep/one.ts:2:needle1\nNo matches");
});

test("three subagents run at once and further ones wait for a free place", async () => {
  const running = new Set<string>();
  let most = 0;
  const { ask } = await agentPlaying({
    parent: handingOver(...["a", "b", "c", "d", "e"].map((task) => ({ task }))),
    child: async (request) => {
      running.add(taskOf(request));
      most = Math.max(most, running.size);
      await Bun.sleep(150);
      running.delete(taskOf(request));
      return fauxAssistantMessage(`did ${taskOf(request)}`);
    },
  });

  expect((await ask()).answer).toBe("did a\ndid b\ndid c\ndid d\ndid e");
  expect(most).toBe(3);
});

test("a report over the limit is cut with a mark, and the subagent was told the limit", async () => {
  let instructions = "";
  const { ask } = await agentPlaying({
    parent: handingOver({ task: "long" }),
    child: (request) => {
      instructions = JSON.stringify(request.messages);
      return fauxAssistantMessage("x".repeat(REPORT_CHARACTERS + 100));
    },
  });

  const { answer } = await ask();

  expect(instructions).toContain("under 2000 tokens");
  expect(answer).toBe(`${"x".repeat(REPORT_CHARACTERS)}\n[Report cut here: it was longer than 2000 tokens]`);
});

test.each([
  [fauxAssistantMessage([], { stopReason: "error", errorMessage: "the model refused" }), "the model refused"],
  [fauxAssistantMessage([]), "it ended without a report"],
])("a subagent that fails is a tool error with the reason, and the parent goes on (%#)", async (response, reason) => {
  let failure: { text: string; isError: boolean } | undefined;
  const { ask } = await agentPlaying({
    parent: (request) => {
      [failure] = resultsIn(request);
      return failure ? fauxAssistantMessage("went on") : handingOver({ task: "fail" })(request);
    },
    child: () => response,
  });

  expect((await ask()).answer).toBe("went on");
  expect(failure?.isError).toBe(true);
  expect(failure?.text).toStartWith("The subagent failed: ");
  expect(failure?.text).toContain(reason);
});

test.each(["faux/other", "other", "Other One"])(
  "a subagent asked for as %s uses that model with its saved thinking level",
  async (name) => {
    let used: unknown;
    const { ask, settings } = await agentPlaying({
      parent: handingOver({ task: "think", model: name }),
      child: (_request, options, _state, model) => {
        used = [model.id, (options as { reasoning?: string }).reasoning];
        return fauxAssistantMessage("done");
      },
    });
    await settings.saveThinking({ provider: "faux", modelId: "other" }, "high");

    await ask();

    expect(used).toEqual(["other", "high"]);
  },
);

test("a model that is not known is a tool error that names the connected ones", async () => {
  const { ask } = await agentPlaying({
    parent: handingOver({ task: "think", model: "nothing" }),
    child: () => fauxAssistantMessage("done"),
  });

  const { answer } = await ask();

  expect(answer).toContain("Unknown model: nothing");
  expect(answer).toContain("Search with available_models.");
});

test("stopping the run stops every subagent and the ones that wait", async () => {
  const started: string[] = [];
  const ended: string[] = [];
  const { agent } = await agentPlaying({
    parent: handingOver(...["a", "b", "c", "d"].map((task) => ({ task }))),
    child: (request, options) => {
      started.push(taskOf(request));
      return new Promise((resolve) => {
        options!.signal!.addEventListener("abort", () => {
          ended.push(taskOf(request));
          resolve(fauxAssistantMessage([], { stopReason: "aborted" }));
        });
      });
    },
  });
  await agent.root.submit({ type: "input", content: "go" }, context);
  await until(() => (started.length === 3 ? true : undefined));

  await agent.root.abort(context);

  expect(ended.sort()).toEqual(["a", "b", "c"]);
  expect(started).toHaveLength(3);
});

test("what the user sends while subagents work goes to the conversation only", async () => {
  const gate = Promise.withResolvers<void>();
  let isStarted = false;
  let child = "";
  const { agent, ask } = await agentPlaying({
    parent: (request) =>
      resultsIn(request).length === 0
        ? handingOver({ task: "wait" })(request)
        : fauxAssistantMessage(JSON.stringify(request.messages)),
    child: async (request) => {
      isStarted = true;
      await gate.promise;
      child = JSON.stringify(request.messages);
      return fauxAssistantMessage("done");
    },
  });
  const asked = ask();
  await until(() => (isStarted ? true : undefined));
  await agent.root.submit({ type: "input", content: "also-this", whenBusy: "steer" }, context);
  gate.resolve();

  expect((await asked).answer).toContain("also-this");
  expect(child).not.toContain("also-this");
});

test("the cost and the cache hit include the subagents once, and the tokens stay those of the conversation", async () => {
  const { agent, conversation, ask } = await agentPlaying({
    parent: handingOver({ task: "work ".repeat(400) }),
    child: () => fauxAssistantMessage("report"),
  });
  await conversation.markFigures();
  await ask();
  const [child] = await agent.harness.commit(
    async (tx) => (await tx.scanConversations({ ownerConversationId: agent.root.id }, 10)).items,
    context,
  );
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.25 };
  const spend = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost };
  await agent.harness.commit(async (tx) => {
    await recordUsage(tx, agent.root.id, "models", "faux/extra", spend);
    await recordUsage(tx, child!.id, "models", "faux/extra", spend);
  }, context);

  const figures = await conversation.figures();

  expect(figures.cost).toBeCloseTo(0.5, 10);
  const usages = Object.values((await agent.harness.usage(context)).models);
  const read = usages.reduce((sum, usage) => sum + usage.cacheRead, 0);
  const prompt = usages.reduce((sum, usage) => sum + usage.input + usage.cacheRead + usage.cacheWrite, 0);
  expect(figures.cacheShare).toBeCloseTo(read / prompt, 10);
  const view = (await conversation.watch()).value;
  const last = view.entries.at(-1)!.model![0] as { usage: (typeof usages)[number] };
  const { input, output, cacheRead, cacheWrite } = last.usage;
  expect(figures.tokens).toBe(input + output + cacheRead + cacheWrite);
});

test("a long subagent on a small model compacts and goes on", async () => {
  let summaries = 0;
  let steps = 0;
  const respond: FauxResponseFactory = (request) => {
    if (JSON.stringify(request.messages[0]).includes("summar")) {
      summaries += 1;
      return fauxAssistantMessage("What happened so far.");
    }
    if (!isSubagent(request)) return handingOver({ task: "read a lot" })(request);
    steps += 1;
    return steps > 12 ? fauxAssistantMessage("read it all") : calling(["read", { path: "big.txt" }]);
  };
  const { ask, project } = await agentPlaying(respond, { contextWindow: 32_768 });
  await writeFile(join(project, "big.txt"), "word ".repeat(4000));

  expect((await ask()).answer).toBe("read it all");
  expect(summaries).toBeGreaterThan(0);
});

test("a subagent on the model of the conversation thinks as much as the conversation", async () => {
  let used: unknown;
  const { agent, ask } = await agentPlaying({
    parent: handingOver({ task: "think" }),
    child: (_request, options, _state, model) => {
      used = [model.id, (options as { reasoning?: string }).reasoning];
      return fauxAssistantMessage("done");
    },
  });
  await agent.root.configure({ model: { provider: "faux", modelId: "other" }, thinkingLevel: "low" }, context);

  await ask();

  expect(used).toEqual(["other", "low"]);
});

test("a stopped call that waits for a free place gives its place to nobody", async () => {
  const takeSlot = createSlots<string>(1, async () => []);
  const stop = new AbortController();
  const held = await takeSlot("held", context, async () => {});
  const stopped = takeSlot("stopped", withAbortSignal(stop.signal, context), async () => {});
  const next = takeSlot("next", context, async () => {});
  await Bun.sleep(0);

  stop.abort(new Error("stopped"));
  held[Symbol.dispose]();

  await expect(stopped).rejects.toThrow("stopped");
  expect(typeof (await next)[Symbol.dispose]).toBe("function");
});

test("the ones that hold a place after a restart count against the limit", async () => {
  const takeSlot = createSlots<string>(2, async () => ["first", "second"]);
  let isWaiting = false;

  const third = takeSlot("third", context, async () => void (isWaiting = true));
  await Bun.sleep(0);
  const again = await takeSlot("first", context, async () => {});

  expect(isWaiting).toBe(true);
  again[Symbol.dispose]();
  expect(typeof (await third)[Symbol.dispose]).toBe("function");
});

const otherForSubagents = { provider: "faux", modelId: "other" };

test.each([
  ["no model", undefined, ["other", "high"]],
  ["a model of its own", "faux/model", ["model", undefined]],
])("with a subagent model set, a call that names %s runs on the right one", async (_name, model, expected) => {
  let used: unknown;
  const { ask, settings } = await agentPlaying({
    parent: handingOver({ task: "think", model }),
    child: (_request, options, _state, ran) => {
      used = [ran.id, (options as { reasoning?: string }).reasoning];
      return fauxAssistantMessage("done");
    },
  });
  await settings.saveThinking(otherForSubagents, "high");
  await settings.saveModelOf("explore-model", otherForSubagents);

  await ask();

  expect(used).toEqual(expected);
});

test.each([
  ["explore", ["other", "model"]],
  ["worker", ["model", "other"]],
] as const)("only the %s kind uses its model when that alone is set", async (set, expected) => {
  const used: string[] = [];
  for (const kind of ["explore", "worker"] as const) {
    const { ask, settings } = await agentPlaying({
      parent: handingOver({ kind, task: "think" }),
      child: (_request, _options, _state, ran) => {
        used.push(ran.id);
        return fauxAssistantMessage("done");
      },
    });
    await settings.saveModelOf(`${set}-model`, otherForSubagents);
    await ask();
  }

  expect(used).toEqual([...expected]);
});

test("a subagent on the subagent model of the settings compacts for the context of that model", async () => {
  let summaries = 0;
  let steps = 0;
  const respond: FauxResponseFactory = (request) => {
    if (JSON.stringify(request.messages[0]).includes("summar")) {
      summaries += 1;
      return fauxAssistantMessage("What happened so far.");
    }
    if (!isSubagent(request)) return handingOver({ task: "read a lot" })(request);
    steps += 1;
    return steps > 12 ? fauxAssistantMessage("read it all") : calling(["read", { path: "big.txt" }]);
  };
  const { ask, project, settings } = await agentPlaying(respond, { otherWindow: 32_768 });
  await settings.saveModelOf("explore-model", otherForSubagents);
  await writeFile(join(project, "big.txt"), "word ".repeat(4000));

  expect((await ask()).answer).toBe("read it all");
  expect(summaries).toBeGreaterThan(0);
});

test("a subagent model of the settings that is not connected is named with its setting", async () => {
  const { ask, settings } = await agentPlaying({
    parent: handingOver({ task: "think" }),
    child: () => fauxAssistantMessage("done"),
  });
  await settings.saveModelOf("explore-model", { provider: "gone", modelId: "model" });

  expect((await ask()).answer).toContain("The explore model of / settings cannot be used: Unknown model: gone/model");
});
