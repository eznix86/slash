import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import * as runtime from "~/sandbox/runtime.ts";
import { fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";
import { calling, type Request, resultsIn } from "~test/support/subagents.ts";
import { fakeNetwork, html, quickClock } from "~test/support/web.ts";

let root = "";
const before = process.env.SLASH_HOME;
const spy = spyOn(runtime, "systemRuntime");

afterEach(async () => {
  spy.mockRestore();
  if (before === undefined) delete process.env.SLASH_HOME;
  else process.env.SLASH_HOME = before;
  await rm(root, { recursive: true, force: true });
});

function cannotStart(): runtime.Runtime {
  let hasFailed = false;
  return {
    async start() {
      hasFailed = true;
      return { kind: "missing", say: "no sandbox here" };
    },
    wrap: async () => {
      throw new Error("nothing is wrapped");
    },
    stop: async () => {},
    hasFailed: () => hasFailed,
  };
}

test("hide and deny still hold after a default sandbox could not start", async () => {
  spy.mockImplementation(cannotStart);
  root = await realpath(await mkdtemp(join(tmpdir(), "slash-sandbox-default-")));
  const [project, slashHome] = [join(root, "project"), join(root, "slash")];
  await mkdir(project);
  process.env.SLASH_HOME = slashHome;
  await Bun.write(join(project, "private/token"), "made-up-token\n");
  const rules = { files: { hide: [join(project, "private")] }, sites: { deny: ["denied.example"] } };
  await Bun.write(join(slashHome, "sandbox.json"), JSON.stringify(rules));
  const calls: [string, object][] = [
    ["bash", { command: "echo ran" }],
    ["read", { path: "private/token" }],
    ["web_read", { url: "http://denied.example/" }],
  ];
  const seen: string[] = [];
  const { faux, models } = fauxModels({ id: "model" });
  const respond = (request: Request) => {
    const found = resultsIn(request);
    if (found.length < calls.length) return calling(calls[found.length]!);
    seen.push(...found.map(({ text }) => text));
    return fauxAssistantMessage("done");
  };
  faux.setResponses(Array.from({ length: 10 }, () => respond));
  const sandbox = { mode: async () => "on" as const, isByDefault: async () => true, slashHome };
  const guard = { person: false, asksBeforeRisky: async () => false, costLimit: async () => undefined, sandbox };
  const { network, sent } = fakeNetwork(() => html("made-up-page"));
  const options = { ...fauxAgentOptions(root, models, project), guard, network, clock: quickClock().clock };
  await using agent = await openAgent(options, context);
  const submission = await agent.root.submit({ type: "input", content: "go" }, context);
  await submission.wait(context);
  expect(seen[0]).toContain("ran");
  expect(seen[1]).toContain("in files.hide of");
  expect(seen[2]).toContain("in sites.deny of");
  expect(seen.join()).not.toContain("made-up-token\n");
  expect(sent).toEqual([]);
});
