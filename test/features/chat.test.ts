import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { createProject, modelCalled, readUntil } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

const fauxCli = join(import.meta.dir, "..", "support", "faux-cli.ts");
const ASKS = "Ask anything";
setDefaultTimeout(20_000);

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

function chat(args: string[] = [], script = "chat") {
  return startInTerminal(project, ["-i", ...args], { FAUX_SCRIPT: script });
}

function inShell(redirect: string, args: string) {
  const command = ["sh", "-c", `"${process.execPath}" "${fauxCli}" ${args} ${redirect}`];
  return startInTerminal({ ...project, command }, [], { FAUX_SCRIPT: "chat" });
}

test("a chat asks, answers in one session, and an empty line ends it", async () => {
  const run = chat();
  await run.shows(ASKS);
  run.type("first\r");
  await run.shows("small has seen 1: first");
  await run.shows(ASKS, 2);
  run.type("second\r");
  await run.shows("small has seen 2: second");
  await run.shows(ASKS, 3);
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toMatch(
    /^\/ in \S+ · alpha\/small\n\n› first\n\nsmall has seen 1: first\n\n\S+ · \d+ MB · \d+% CPU · small · \d+K?\/128K\n\n› second\n\nsmall has seen 2: second\n\n\S+ · \d+ MB · \d+% CPU · small · \d+K?\/128K · CH \d+%$/,
  );
  expect(await project.sessions()).toHaveLength(1);
});

test.each([
  ["Esc", "\x1b"],
  ["Ctrl+C", "\x03"],
  ["Ctrl+D", "\x04"],
  ["Ctrl+D after some text", "half\x04"],
])("%s at the chat prompt ends it quietly", async (_name, keys) => {
  const run = chat();
  await run.shows(ASKS);
  run.type(keys);
  expect(await run.child.exited).toBe(0);
  expect(run.display()).not.toContain("Interrupted");
  expect(run.display()).not.toContain("›");
});

test("a chat starts with the prompt given, and --model and --new apply", async () => {
  await project.run("report", ["earlier"]);
  const run = chat(["--new", "--model", "big", "fix", "the", "tests"]);
  await run.shows("big has seen 1: fix the tests");
  await run.shows(ASKS);
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("· alpha/big · new session\n\n› fix the tests\n\n");
  expect(await project.sessions()).toHaveLength(2);
});

test("pasted line breaks are sent as typed, stay visible, and stdout holds only the answers", async () => {
  const run = inShell("> answers.txt", "-i");
  await run.shows(ASKS);
  run.type("\x1b[200~line one\r\n\r\n  line two\x1b[201~");
  await run.shows("line two");
  run.type("\r");
  await run.shows(ASKS, 2);
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("› line one\n\n    line two\n\n");
  expect(await Bun.file(join(project.folder, "answers.txt")).text()).toBe("small has seen 1: line one\n\n  line two\n");
});

test("a text longer than the screen is sent whole and stays visible", async () => {
  const run = chat();
  await run.shows(ASKS);
  const lines = Array.from({ length: 60 }, (_, index) => `row ${index}.`);
  run.type(`\x1b[200~${lines.join("\n")}\x1b[201~`);
  await run.shows("row 59.");
  run.type("\r");
  await run.shows(ASKS, 2);
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  const sent = `› ${lines.join("\n  ")}\n\n`;
  expect(run.display()).toContain(sent);
});

test("Ctrl+C during an answer stops that answer, and the chat goes on", async () => {
  const run = chat([], "interrupt");
  await run.shows(ASKS);
  run.type("wait\r");
  await modelCalled(project);
  run.type("\x03");
  await run.shows("✗ Interrupted");
  await run.shows(ASKS, 2);
  run.type("again\r");
  await run.shows("small has seen 2: again");
  await run.shows(ASKS, 3);
  run.type("\r");
  expect(await run.child.exited).toBe(0);
});

test("a failed answer prints its error, and the chat asks again", async () => {
  const run = chat([], "failing");
  await run.shows(ASKS);
  run.type("go\r");
  await run.shows("✗ Run failed");
  await run.shows(ASKS, 2);
  run.type("again\r");
  await run.shows("small has seen 2: again");
  await run.shows(ASKS, 3);
  run.type("\r");
  expect(await run.child.exited).toBe(0);
});

test("what is typed during an answer waits at the next prompt, and its Enter does not send it", async () => {
  const run = chat([], "later");
  await run.shows(ASKS);
  run.type("go\r");
  await modelCalled(project);
  run.type("dra");
  run.type("ft\r");
  run.type("\x1b");
  await run.shows("› draft");
  await Bun.sleep(200);
  expect(run.display()).not.toContain("seen 2");
  run.type("\r");
  await run.shows("small has seen 2: draft");
  await run.shows(ASKS, 3);
  run.type("\r");
  expect(await run.child.exited).toBe(0);
});

test("a chat finishes an unfinished run first", async () => {
  const killed = startInTerminal(project, ["count"], { FAUX_SCRIPT: "slow" });
  await killed.shows("token20 ");
  killed.child.kill("SIGKILL");
  await killed.child.exited;

  const run = chat(["and then?"], "resumed");
  await run.shows("new answer");
  await run.shows(ASKS);
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toMatch(/Resuming the unfinished run[\s\S]*resumed answer[\s\S]*new answer/);
});

test("a resumed run is printed once, also with a message to send after it", async () => {
  const killed = startInTerminal(project, ["count"], { FAUX_SCRIPT: "slow" });
  await killed.shows("token20 ");
  killed.child.kill("SIGKILL");
  await killed.child.exited;

  const run = chat(["and then?"], "resumed");
  await run.shows("new answer");
  await run.shows(ASKS);
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  for (const once of ["› count", "resumed answer", "› and then?", "new answer"]) {
    expect(run.display().split(once)).toHaveLength(2);
  }
});

test("a chat holds the folder while it waits", async () => {
  const run = chat();
  await run.shows(ASKS);
  expect((await project.run("report", ["me too"])).stderr).toContain("Another run is already working");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
});

test("each answer of a chat is measured on its own", async () => {
  const run = chat();
  await run.shows(ASKS);
  await Bun.sleep(2000);
  run.type("go\r");
  await run.shows("% CPU");
  await run.shows(ASKS, 2);
  run.type("\r");
  await run.child.exited;
  expect(run.display()).toMatch(/\n(\d{1,3}ms|1\.\ds) · \d+ MB/);
});

test("without a terminal, -i says so at once and reads nothing", async () => {
  const child = Bun.spawn([...project.command, "-i", "go"], {
    cwd: project.folder,
    env: project.env("chat"),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const error = await readUntil(child.stderr, "\n");
  expect(await child.exited).toBe(1);
  expect(error).toBe("/: / -i needs a terminal for both the keyboard and stderr\n");
});

test("-i with stderr away from the terminal is refused", async () => {
  const run = inShell("2> errors.txt", "-i go");
  expect(await run.child.exited).toBe(1);
  expect(await Bun.file(join(project.folder, "errors.txt")).text()).toContain("/ -i needs a terminal");
});
