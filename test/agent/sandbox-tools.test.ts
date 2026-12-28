import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import type { SandboxMode } from "~/sandbox/types.ts";
import { fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";
import { calling, handingOver, play, reportsResults, type Request, resultsIn } from "~test/support/subagents.ts";
import { fakeNetwork, html, quickClock } from "~test/support/web.ts";

let root = "";
let project = "";
let slashHome = "";
const before = process.env.SLASH_HOME;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "slash-sandbox-tools-")));
  [project, slashHome] = [join(root, "project"), join(root, "slash")];
  await mkdir(project);
  process.env.SLASH_HOME = slashHome;
  await Bun.write(join(project, "private/token"), "made-up-token\n");
  await Bun.write(join(project, "open"), "made-up-open\n");
});
afterEach(async () => {
  if (before === undefined) delete process.env.SLASH_HOME;
  else process.env.SLASH_HOME = before;
  await rm(root, { recursive: true, force: true });
});

type Call = [name: string, args: object];

const rules = (stored: object | string) =>
  Bun.write(join(slashHome, "sandbox.json"), typeof stored === "string" ? stored : JSON.stringify(stored));

const hidden = () => rules({ files: { hide: [join(project, "private")] } });

type Given = { mode?: SandboxMode; subagent?: "explore" | "worker" };

async function results(calls: Call[], { mode = "on", subagent }: Given = {}) {
  const seen: string[] = [];
  const { faux, models } = fauxModels({ id: "model" });
  const doing = (request: Request) => {
    const found = resultsIn(request);
    if (found.length < calls.length) return calling(calls[found.length]!);
    seen.push(...found.map(({ text }) => text));
    return fauxAssistantMessage("done");
  };
  const handing = subagent && handingOver({ kind: subagent, task: "look" });
  const respond = handing
    ? play({
        parent: (request) => (resultsIn(request).length === 0 ? handing(request) : reportsResults(request)),
        child: doing,
      })
    : doing;
  faux.setResponses(Array.from({ length: 30 }, () => respond));
  const sandbox = { mode: async () => mode, slashHome };
  const guard = { person: false, asksBeforeRisky: async () => false, costLimit: async () => undefined, sandbox };
  const { network, sent } = fakeNetwork(({ url }) =>
    url.endsWith("/hop")
      ? new Response(null, { status: 302, headers: { location: "http://denied.example/" } })
      : html("made-up-page"),
  );
  const options = { ...fauxAgentOptions(root, models, project), guard, network, clock: quickClock().clock };
  await using agent = await openAgent(options, context);
  const submission = await agent.root.submit({ type: "input", content: "go" }, context);
  await submission.wait(context);
  return { seen, sent };
}

test("with ask-first off, a change of a rules file is still asked about", async () => {
  const file = join(slashHome, "sandbox.json");
  await rules({});
  const { seen } = await results([
    ["write", { path: file, content: "{ }" }],
    ["edit", { path: file, edits: [{ oldText: "{}", newText: "{ }" }] }],
    ["bash", { command: `echo '{ }' > ${file}` }],
  ]);
  expect(seen).toHaveLength(3);
  for (const text of seen) expect(text).toContain("changes the files of slash");
  expect(await readFile(file, "utf8")).toBe("{}");
});

test("with the sandbox off, ask-first off asks nothing about a rules file", async () => {
  const file = join(slashHome, "sandbox.json");
  await results([["write", { path: file, content: "{}" }]], { mode: "off" });
  expect(existsSync(file)).toBe(true);
});

test("read, write and edit refuse a hidden file, and the note names the entry", async () => {
  await hidden();
  const { seen } = await results([
    ["read", { path: "private/token" }],
    ["write", { path: "private/new", content: "x" }],
    ["edit", { path: "private/token", edits: [{ oldText: "made-up-token", newText: "x" }] }],
    ["read", { path: "open" }],
  ]);
  const entry = `${JSON.stringify(join(project, "private"))} in files.hide of`;
  expect(seen[0]).toContain(`[sandbox: reading private/token is blocked: ${entry}`);
  expect(seen[1]).toContain(`[sandbox: writing private/new is blocked: ${entry}`);
  expect(seen[2]).toContain(`[sandbox: writing private/token is blocked: ${entry}`);
  expect(seen[3]).toContain("made-up-open");
  expect(seen.join()).not.toContain("made-up-token\n");
  expect(existsSync(join(project, "private/new"))).toBe(false);
});

test.each(["explore", "worker"] as const)("a %s subagent does not read a hidden file either", async (subagent) => {
  await hidden();
  const { seen } = await results([["read", { path: "private/token" }]], { subagent });
  expect(seen[0]).toContain("in files.hide of");
});

test("grep and find refuse a hidden folder, and leave it out of a search above it", async () => {
  await hidden();
  const { seen } = await results(
    [
      ["grep", { pattern: "made-up" }],
      ["find", { glob: "**/*" }],
      ["grep", { pattern: "made-up", path: "private" }],
      ["find", { glob: "*", path: "private" }],
    ],
    { subagent: "explore" },
  );
  expect(seen[0]).toContain("made-up-open");
  expect(seen[0]).not.toContain("made-up-token");
  expect(seen[1]).toContain("open");
  expect(seen[1]).not.toContain("token");
  expect(seen[2]).toContain("[sandbox: reading private is blocked");
  expect(seen[3]).toContain("[sandbox: reading private is blocked");
});

test("web_read does not reach a denied site, also not after a redirect", async () => {
  await rules({ sites: { deny: ["denied.example"] } });
  const { seen, sent } = await results([
    ["web_read", { url: "http://denied.example/" }],
    ["web_read", { url: "http://open.example/hop" }],
    ["web_read", { url: "http://open.example/" }],
  ]);
  const note = '[sandbox: no connection to denied.example: "denied.example" in sites.deny of';
  expect(seen[0]).toContain(note);
  expect(seen[1]).toContain(note);
  expect(seen[2]).toContain("made-up-page");
  expect(sent).toHaveLength(2);
});

test("with a broken rules file the tools say what is broken, also inside the project", async () => {
  await rules({ files: { hide: ["private"] } });
  const { seen, sent } = await results([
    ["read", { path: "open" }],
    ["web_read", { url: "http://open.example/" }],
  ]);
  for (const text of seen) expect(text).toContain('files.hide has "private"');
  expect(sent).toEqual([]);
});

const outsideSandbox = "It runs outside the sandbox, where your sandbox rules do not hold.";
const opened: Call = ["terminal", { action: "open", command: "echo made-up-line" }];

test("with a hidden place, a terminal asks for its own yes, also with ask-first off", async () => {
  await hidden();
  const { seen } = await results([
    opened,
    ["terminal", { action: "open" }],
    ["terminal", { action: "type", id: "t1", text: "echo typed\n" }],
  ]);
  for (const result of seen) expect(result).toContain(outsideSandbox);
});

test("with a denied site, a terminal asks too", async () => {
  await rules({ sites: { deny: ["denied.example"] } });
  const { seen } = await results([opened]);
  expect(seen[0]).toContain(outsideSandbox);
});

test("without hide or deny, and with the sandbox off, a terminal asks nothing", async () => {
  await rules({ sites: { allow: ["allowed.example"] } });
  expect((await results([opened])).seen[0]).not.toContain(outsideSandbox);
  await hidden();
  expect((await results([opened], { mode: "off" })).seen[0]).not.toContain(outsideSandbox);
});

test("with a broken rules file, the rules files can still be read and repaired", async () => {
  const file = join(slashHome, "sandbox.json");
  await rules('{"made-up-mistake"');
  const { seen } = await results([
    ["read", { path: file }],
    ["write", { path: file, content: "{}" }],
    ["edit", { path: file, edits: [{ oldText: "made-up", newText: "other" }] }],
    ["read", { path: join(project, "open") }],
    opened,
  ]);
  expect(seen[0]).toContain("made-up-mistake");
  for (const result of seen.slice(1, 3)) {
    expect(result).not.toContain("the call did not run");
    expect(result).toContain("nobody can approve it");
  }
  for (const result of seen.slice(3)) expect(result).toContain(`[sandbox: the call did not run. ${file}:`);
});
