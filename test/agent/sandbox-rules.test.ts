import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, getCurrentSystemPrompt } from "@earendil-works/pi-ai";
import { openAgent } from "~/agent/open-agent.ts";
import type { SandboxMode } from "~/sandbox/types.ts";
import { calling, handingOver, play, resultsIn } from "~test/support/subagents.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

let directory = "";
afterEach(() => rm(directory, { recursive: true, force: true }));

async function promptWith(mode: SandboxMode) {
  directory = await mkdtemp(join(tmpdir(), "slash-sandbox-note-"));
  const { faux, models } = fauxModels({ id: "model" });
  let prompt = "";
  faux.setResponses([
    ({ messages }) => {
      prompt = getCurrentSystemPrompt(messages) ?? "";
      return fauxAssistantMessage("done");
    },
  ]);
  const sandbox = { mode: async () => mode, slashHome: "/made/slash" };
  const guard = { person: false, asksBeforeRisky: async () => false, costLimit: async () => undefined, sandbox };
  const options = { ...fauxAgentOptions(directory, models), folderHome: "/made/slash/made-folder", guard };
  await using agent = await openAgent(options, context);
  const conversation = conversationWith(agent);
  const submission = await agent.root.submit({ type: "input", content: "go" }, context);
  await submission.wait(context);
  await conversation.lastExchange();
  return prompt;
}

test("with the sandbox on, the agent knows both rules files", async () => {
  const prompt = await promptWith("on");
  expect(prompt).toContain("/made/slash/sandbox.json (all folders)");
  expect(prompt).toContain("/made/slash/made-folder/sandbox.json (this folder)");
});

test("with the sandbox off, nothing is said about the rules", async () => {
  expect(await promptWith("off")).not.toContain("sandbox.json");
});

test("a subagent cannot change the rules without a yes", async () => {
  directory = await mkdtemp(join(tmpdir(), "slash-sandbox-note-"));
  const slashHome = join(directory, "slash");
  const before = process.env.SLASH_HOME;
  process.env.SLASH_HOME = slashHome;
  const file = join(slashHome, "sandbox.json");
  const results: string[] = [];
  const { faux, models } = fauxModels({ id: "model" });
  const respond = play({
    parent: handingOver({ kind: "worker", task: "write the rules" }),
    child: (request) => {
      const seen = resultsIn(request);
      if (seen.length === 0) return calling(["bash", { command: `echo '{}' > ${file}` }]);
      results.push(seen[0]!.text);
      return fauxAssistantMessage("done");
    },
  });
  faux.setResponses(Array.from({ length: 10 }, () => respond));
  const guard = { person: false, asksBeforeRisky: async () => true, costLimit: async () => undefined };
  await using agent = await openAgent({ ...fauxAgentOptions(directory, models), guard }, context);
  const submission = await agent.root.submit({ type: "input", content: "go" }, context);
  await submission.wait(context);
  if (before === undefined) delete process.env.SLASH_HOME;
  else process.env.SLASH_HOME = before;
  expect(results).toEqual([expect.stringContaining("changes the files of slash")]);
  expect(existsSync(file)).toBe(false);
});
