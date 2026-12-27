import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { createProject, readUntil } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

const ASKS = "Ask anything";
setDefaultTimeout(20_000);
let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

async function chat(args: string[] = ["-i"]) {
  const run = startInTerminal(project, args, { FAUX_SCRIPT: "chat" });
  await run.shows(ASKS);
  let prompts = 1;
  return {
    ...run,
    async send(message: string) {
      run.type(`${message}\r`);
      await run.shows(ASKS, ++prompts);
    },
    async end() {
      while (!run.display().split("\n").slice(-3).join("\n").includes(ASKS)) await Bun.sleep(20);
      run.type("\x1b");
      expect(await run.child.exited).toBe(0);
    },
  };
}

test("/sessions switches the chat, and shows the first line and the last exchange", async () => {
  await project.run("report", ["older question"]);
  await project.run("report", ["new", "newer question"]);
  const run = await chat();
  run.type("/s\r");
  await run.shows("Choose a session");
  run.type("\x1b[B\r");
  await run.shows(ASKS, 2);
  expect(run.display()).toContain("› older question\n\nsmall has seen 1: older question");
  expect(run.display().match(/\/ in /g)).toHaveLength(2);
  run.type("next\r");
  await run.shows("small has seen 2: next");
  await run.end();
  expect((await project.run("report", ["after"])).stdout).toBe("small has seen 3: after\n");
});

test("the last answer of a chosen session has the look of a new one", async () => {
  await project.run("report", ["say **bold** words"]);
  await project.run("report", ["new", "newer question"]);
  const run = await chat();
  run.type("/s\r");
  await run.shows("Choose a session");
  run.type("\x1b[B\r");
  await run.shows(ASKS, 2);
  expect(run.display()).toContain("small has seen 1: say bold words");
  await run.end();
});

test("Esc in the list stays in the chat", async () => {
  await project.run("report", ["earlier"]);
  const run = await chat();
  run.type("/ sessions\r");
  await run.shows("Choose a session");
  run.type("\x1b");
  await run.shows(ASKS, 2);
  run.type("on\r");
  await run.shows("small has seen 2: on");
  await run.end();
});

test("/new starts a new session, and /help lists the words of the chat", async () => {
  await project.run("report", ["earlier"]);
  const run = await chat();
  await run.send("/new");
  expect(run.display()).toContain("· new session");
  await run.send("/help");
  expect(run.display()).toContain("/sessions");
  run.type("first\r");
  await run.shows("small has seen 1: first");
  await run.end();
  expect(await project.sessions()).toHaveLength(2);
});

test("/global switches to the global conversation and releases the folder", async () => {
  await project.run("report", ["g", "about monads"]);
  const run = await chat();
  await run.send("/g");
  expect(run.display()).toContain("/ global in ");
  expect(run.display()).toContain("› about monads\n\nsmall has seen 1: about monads");
  expect((await project.run("report", ["the folder is free"])).exitCode).toBe(0);
  expect((await project.run("report", ["g", "no"])).stderr).toContain("the global conversation");
  run.type("next\r");
  await run.shows("small has seen 2: next");
  await run.end();
});

test("/global stays in the folder while another run holds the global conversation", async () => {
  const holder = project.start("hang", ["g", "wait"]);
  try {
    await readUntil(holder.stderr, "model called");
    const run = await chat();
    await run.send("/global");
    expect(run.display()).toContain("✗ Another run is already working in the global conversation");
    run.type("still here\r");
    await run.shows("small has seen 1: still here");
    expect((await project.run("report", ["me too"])).stderr).toContain("Another run is already working");
    await run.end();
  } finally {
    holder.kill("SIGKILL");
    await holder.exited;
  }
});

test("/models changes the default model, and the chat goes on with it", async () => {
  const run = await chat();
  run.type("one\r");
  await run.shows("small has seen 1: one");
  await run.shows(ASKS, 2);
  run.type("/m\r");
  await run.shows("Choose the default model");
  run.type("big");
  run.type("\r");
  await run.shows(ASKS, 3);
  run.type("two\r");
  await run.shows("big has seen 2: two");
  await run.end();
  expect((await project.read("settings.json")).model).toEqual({ provider: "alpha", modelId: "big" });
});

test("an unknown word, a path and a sentence are sent as messages", async () => {
  const run = await chat();
  for (const [index, message] of ["/foo", "/Users/me/file has a bug", "/models are slow"].entries()) {
    await run.send(message);
    await run.shows(`small has seen ${index + 1}: ${message}`);
  }
  await run.end();
});

test("/global in the global chat goes back to the folder's session", async () => {
  await project.run("report", ["about the folder"]);
  const run = await chat(["g"]);
  await run.send("/global");
  expect(run.display()).toContain("› about the folder\n\nsmall has seen 1: about the folder");
  expect((await project.run("report", ["g", "free"])).exitCode).toBe(0);
  run.type("next\r");
  await run.shows("small has seen 2: next");
  await run.end();
});

test("a chosen session that cannot be opened prints why, and the chat stays where it was", async () => {
  const other = join(project.root, "other");
  await mkdir(other);
  await project.run("report", ["from elsewhere"], other);
  await project.run("report", ["at home"]);
  const [foreign] = await project.sessions(other);
  const source = join(project.home, folderName(other), foreign!);
  await cp(source, join(project.home, folderName(project.folder), foreign!), { recursive: true });
  const run = await chat();
  run.type("/s\r");
  await run.shows("Choose a session");
  run.type("\x1b[B\r");
  await run.shows(ASKS, 2);
  expect(run.display()).toContain("belongs to");
  run.type("next\r");
  await run.shows("small has seen 2: next");
  await run.end();
  expect((await project.run("report", ["after"])).stdout).toBe("small has seen 3: after\n");
});

test.each(["/exit", "/quit", "exit", "quit"])("%s leaves the chat and is not sent to the model", async (line) => {
  const run = await chat();
  run.type(`${line}\r`);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).not.toContain("has seen");
});

test("a mistyped command stays in the input, where it can be put right", async () => {
  const run = await chat();
  run.type("/modles\r");
  await run.shows("No command /modles. Did you mean /models?");
  run.type(" are here\r");
  await run.shows("small has seen 1: /modles are here");
  await run.end();
});

test("Enter a second time sends a refused word as it is", async () => {
  const run = await chat();
  run.type("/modles\r");
  await run.shows("Enter again sends it as it is.");
  run.type("\r");
  await run.shows("small has seen 1: /modles");
  await run.end();
});

test("/exit during a run is not sent to the model", async () => {
  const run = startInTerminal(project, ["-i", "go"], { FAUX_SCRIPT: "step" });
  await run.shows("while [");
  run.type("/");
  await run.shows("esc close");
  run.type("exit\r");
  await run.shows("/exit was not sent to the model. Ctrl+C stops the run.");
  await Bun.write(join(project.folder, "go"), "");
  await run.shows(ASKS);
  expect(run.screen()).not.toContain(": exit");
  run.type("/exit\r");
  expect(await run.child.exited).toBe(0);
});
