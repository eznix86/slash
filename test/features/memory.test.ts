import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);
let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject({ command: [process.execPath, join(import.meta.dir, "../support/memory-cli.ts")] });
});
afterEach(() => project.remove());

const HELP = "enter edit · x remove";
const folderNotes = () => join(project.home, folderName(project.folder), "memory.md");
const globalNotes = () => join(project.home, "_global", "memory.md");
const text = (path: string) => Bun.file(path).text();

async function write(path: string, notes: string) {
  await mkdir(join(path, ".."), { recursive: true });
  await Bun.write(path, notes);
}

async function told(script: string, args: string[]) {
  const { stdout, stderr, exitCode } = await project.run(script, args);
  expect(exitCode).toBe(0);
  return { stderr, answer: JSON.parse(stdout) };
}

test("a note is known at the next opening, appended after a history that stays as it was", async () => {
  await write(folderNotes(), "- Deploys happen on fridays\n");
  const first = await told("learn", ["learn this"]);
  expect(first.answer).toHaveLength(1);
  expect(first.answer[0].memory).not.toContain("bun test");
  expect(first.stderr).toContain("Remembered: Tests run with bun test\nRemembered: The user is called Sam\n");
  expect(await text(folderNotes())).toMatch(/^- Deploys happen on fridays\n- Tests run with bun test \(\d{4}-/);
  expect(await text(globalNotes())).toStartWith("- The user is called Sam (");

  const second = await told("systems", ["again"]);
  expect(second.answer).toHaveLength(2);
  expect(second.answer[0]).toEqual(first.answer[0]);
  expect(Object.keys(second.answer[1])).toEqual(["memory"]);
  expect(second.answer[1].memory).toStartWith("Memory: notes kept from earlier sessions.");
  expect(second.answer[1].memory).toMatch(/user's message wins, then AGENTS\.md, then memory/);
  expect(second.answer[1].memory).toMatch(
    /<memory scope="global" file=".*_global\/memory\.md">\n- The user is called Sam.*\n<\/memory>\n\n<memory scope="folder"/,
  );
});

test("a note can be changed and forgotten, and the run says so", async () => {
  await told("learn", ["learn this"]);
  const run = startInTerminal(project, ["new", "you are wrong"], { FAUX_SCRIPT: "revise" });
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("● Changed notes");
  expect(run.display()).toContain("├ Changed a note: Tests run with bun run test\n└ Forgot: The user is called Sam");
  expect(await text(folderNotes())).toMatch(/^- Tests run with bun run test \(.*\)\n$/);
  expect(await text(globalNotes())).toBe("");
});

test("a password is refused and not shown in the line of the run", async () => {
  const { stdout, stderr } = await project.run("leak", ["keep it"]);
  expect(stdout).toContain("memory never keeps those");
  expect(stderr).toContain("Couldn't remember: something that looks like a secret");
  expect(stderr).not.toContain("hunter2");
  expect(await Bun.file(folderNotes()).exists()).toBe(false);
});

test("a subagent gets the notes and not the tool", async () => {
  await write(folderNotes(), "- marker-note\n");
  const { answer } = await told("delegate", ["look"]);
  expect(answer.prompt).toContain("- marker-note");
  expect(answer.prompt).toContain("You are a subagent");
  expect(answer.tools).not.toContain("remember");
});

test("the global conversation gets and keeps only global notes", async () => {
  await write(folderNotes(), "- marker-folder\n");
  await write(globalNotes(), "- marker-global\n");
  const { answer } = await told("given", ["g", "hello"]);
  expect(answer.prompt).toContain("marker-global");
  expect(answer.prompt).not.toContain("marker-folder");
  expect(answer.tools).toContain("remember");
  const run = startInTerminal(project, ["g", "n", "keep it"], { FAUX_SCRIPT: "anywhere" });
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("● Remembered: Answer in English");
  expect(await text(globalNotes())).toContain("- Answer in English (");
  expect(await text(folderNotes())).toBe("- marker-folder\n");
});

test("without a terminal the notes are printed one per line", async () => {
  expect((await project.run("given", ["memory"])).stdout).toBe("Nothing remembered yet\n");
  await write(folderNotes(), "# Head\n- one (2026-01-02)\ntwo \x1b[31mred\n");
  await write(globalNotes(), "- everywhere\n");
  expect((await project.run("given", ["memories"])).stdout).toBe("one (2026-01-02)\ntwo red\n");
  expect((await project.run("given", ["g", "memory"])).stdout).toBe("everywhere\n");
});

async function open(args: string[]) {
  const run = startInTerminal(project, args);
  await run.shows(HELP);
  return {
    ...run,
    async press(keys: string, shown: string) {
      const from = run.raw().length;
      run.type(keys);
      while (!Bun.stripANSI(run.raw().slice(from)).includes(shown)) await Bun.sleep(20);
    },
    async close() {
      run.type("\x1b");
      expect(await run.child.exited).toBe(0);
    },
  };
}

test("an empty list says how notes come to be", async () => {
  const run = await open(["memory"]);
  expect(run.display()).toContain(
    "Memory · empty\n\n  Nothing remembered yet. Tell the agent to remember something, or correct it.",
  );
  await run.close();
});

test("enter edits a note and x twice removes one, and other lines stay", async () => {
  await write(folderNotes(), "# Head\n- one\n- two\n");
  const run = await open(["memory"]);
  expect(run.display()).toContain("Memory · 2 notes\n\n› one\n  two");
  await run.press("\r", "Edit note");
  await run.press(" more", "one more");
  await run.press("\r", HELP);
  await run.shows("› one more");
  await run.press("\x1b[B", "› ");
  await run.press("x", "press x again to remove");
  await Bun.sleep(300);
  run.type("x");
  await run.shows("Memory · 1 note");
  await run.close();
  expect(await text(folderNotes())).toMatch(/^# Head\n- one more \(.*\)\n$/);
});

test("/memory in a chat opens the list, and / g memory shows the global notes", async () => {
  await write(globalNotes(), "- everywhere\n");
  const global = await open(["g", "memory"]);
  expect(global.display()).toContain("Global memory · 1 note\n\n› everywhere");
  await global.close();

  const chat = startInTerminal(project, ["-i"]);
  await chat.shows("Ask anything");
  chat.type("/memory\r");
  await chat.shows(HELP);
  chat.type("\x1b");
  await chat.shows("Ask anything", 2);
  chat.type("\x1b");
  expect(await chat.child.exited).toBe(0);
});

test("a note removed with /memory in a chat is not known at the next message", async () => {
  await write(folderNotes(), "- marker-note\n");
  const chat = startInTerminal(project, ["-i"], { FAUX_SCRIPT: "knows" });
  await chat.shows("Ask anything");
  chat.type("one\r");
  await chat.shows("it knows the note");
  await chat.shows("Ask anything", 2);
  chat.type("/memory\r");
  await chat.shows(HELP);
  chat.type("x");
  await chat.shows("press x again to remove");
  await Bun.sleep(300);
  chat.type("x");
  await chat.shows("Memory · empty");
  chat.type("\x1b");
  await chat.shows("Ask anything", 3);
  chat.type("two\r");
  await chat.shows("it has no note");
  chat.type("\x1b");
  expect(await chat.child.exited).toBe(0);
});
