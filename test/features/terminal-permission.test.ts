import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { shown } from "~test/support/open-task.ts";
import { createProject, finished } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => (project = await createProject()));
afterEach(() => project.remove());

const env = () => ({ SHELL: "/bin/sh", HOME: project.root });

async function alone(script: string) {
  const child = Bun.spawn([...project.command, "go"], {
    cwd: project.folder,
    env: { ...project.env(script), ...env() },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  return finished(child);
}

const asked = (script: string) => startInTerminal(project, ["go"], { ...env(), FAUX_SCRIPT: script });

const refusals = (text: string) =>
  text.split("Tool call blocked: nobody can approve it here, so it did not run. It pushes to a remote.").length - 1;

test("without a person a risky line in a shell, and a risky command to open, are refused", async () => {
  const { stdout } = await alone("risky");
  expect(refusals(stdout)).toBe(2);
  expect(stdout).toContain("$ echo harmless");
  expect(stdout).toContain("t2 · cat · running");
});

test("the question names the terminal and the line, and yes types it", async () => {
  const run = asked("risky");
  await run.shows("y once");
  expect(run.display()).toContain("Run this in t1?\n\n  git push origin main\n\n  It pushes to a remote.");
  run.type("y");
  await shown(run, /Run this command\?\n\n  git push origin main\n\n  It pushes to a remote\.[\s\S]*y once/);
  run.type("n");
  await run.shows("Why not?");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("t2 · cat · running");
  expect(run.display()).toContain("not a git repository");
});

test("a line is asked about when enter runs it", async () => {
  const { stdout } = await alone("risky2");
  expect(refusals(stdout)).toBe(1);
  expect(stdout).toContain("$ git push origin main");
});

test("a line inside another shell is judged without the folder, and cannot be allowed for good", async () => {
  await Bun.write(`${project.folder}/build/out`, "x");
  const run = asked("inside");
  await run.shows("y once");
  expect(run.display()).toContain(
    "Run this in t1?\n\n  rm -rf build\n\n  It deletes files that git cannot bring back.",
  );
  expect(run.display()).toContain("└ Typing in t1 · bash rm -rf build");
  expect(run.display()).not.toContain("a in this session");
  run.type("n");
  await run.shows("Why not?");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
});

const nobody = (says: string) => `Tool call blocked: nobody can approve it here, so it did not run. It ${says}.`;

test("text with a control character is not typed", async () => {
  const { stdout } = await alone("control");
  expect(stdout).toContain("text holds a control character. Only tab and line breaks can be typed: use keys");
  expect(stdout).not.toContain("not a git repository");
});

test("a shell that was opened by another name is judged as a shell", async () => {
  const { stdout } = await alone("nested");
  expect(refusals(stdout)).toBe(2);
});

test("text for a program that a shell runs is not judged, and the lines after it are not typed into the shell", async () => {
  const { stdout } = await alone("replInShell");
  expect(refusals(stdout)).toBe(0);
  expect(stdout).toContain("'git push origin main'\n>>>");
  expect(stdout).toContain("Stopped before the end: t1 is at a shell now, and the rest was not typed.");
  expect(stdout).not.toContain("not a git repository");
});

test("enter on a line that keys changed is always asked about", async () => {
  const { stdout } = await alone("unread");
  expect(stdout.split(nobody("runs a line that cannot be read, because keys changed it")).length - 1).toBe(2);
});

test("the question about a line that keys changed shows the row on the screen", async () => {
  const run = asked("unread");
  await run.shows("y once");
  expect(run.display()).toMatch(
    /Run this in t1\?\n\n {2}[^\n]*\$\n\n {2}It runs a line that cannot be read, because keys changed it\./,
  );
  expect(run.display()).not.toContain("a in this session");
  run.type("n");
  await run.shows("Why not?");
  run.type("\r");
  await shown(run, /not allowed by the user[\s\S]*y once/);
  run.type("n");
  await run.shows("Why not?", 2);
  run.type("\r");
  expect(await run.child.exited).toBe(0);
});

test("a line whose program is named by a variable is always asked about", async () => {
  const { stdout } = await alone("variable");
  expect(stdout).toContain(nobody("runs a program that a variable names"));
});

test("of two calls judged at once only one is typed", async () => {
  const { stdout } = await alone("atOnce");
  expect(stdout).toContain(
    "Not typed: t1 was typed in or visited after this call was checked. Read it, then type again.",
  );
});
