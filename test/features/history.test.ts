import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { appendFile, chmod } from "node:fs/promises";
import { join } from "node:path";
import { createProject, finished } from "~test/support/project.ts";
import { until } from "~test/support/background.ts";
import { addBrokenResult, addCommandsOfYours, addExchanges, sessionOf } from "~test/support/made-conversation.ts";
import { type Run, shown } from "~test/support/open-task.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const ASKS = "Ask anything";

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

const chat = (args: string[] = ["-i"], script = "chat", size?: { columns: number; rows: number }) =>
  startInTerminal(project, args, { FAUX_SCRIPT: script }, size);

async function leave(run: Run) {
  await run.shows(ASKS);
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
}

const occurrences = (text: string, part: string) => text.split(part).length - 1;

test("a chat opened in a folder with a session prints the whole conversation first", async () => {
  await project.run("report", ["first question"]);
  await project.run("report", ["second question"]);
  const run = chat();
  await run.shows(ASKS);
  expect(run.display()).toMatch(
    /^continues "first question"\n\/ in \S+ · alpha\/small\n\n› first question\n\nsmall has seen 1: first question\n\n\n› second question\n\nsmall has seen 2: second question\n\n/,
  );
  expect(run.display()).toContain("small has seen 2: second question\n\n\n› Ask anything");
  expect(run.display()).not.toContain("Earlier");
  await leave(run);
});

test("a session chosen in the list is printed whole", async () => {
  await project.run("report", ["older question"]);
  await project.run("report", ["and one more"]);
  await project.run("report", ["new", "newer question"]);
  const run = chat();
  await run.shows(ASKS);
  run.type("/s\r");
  await run.shows("Sessions\r\n");
  run.type("\x1b[B\r");
  await run.shows(ASKS, 2);
  expect(run.display()).toContain(
    "› older question\n\nsmall has seen 1: older question\n\n\n› and one more\n\nsmall has seen 2: and one more\n\n",
  );
  await leave(run);
});

test("the ctrl+o page has the conversation that is open, and each turn once", async () => {
  await project.run("report", ["older question"]);
  await project.run("report", ["new", "newer question"]);
  const run = chat();
  await run.shows(ASKS);
  async function send(line: string, printed: string) {
    run.type(`${line}\r`);
    await shown(run, new RegExp(`${line}\\n[\\s\\S]*${printed}[\\s\\S]*› ${ASKS}$`));
  }
  async function choose(key: string, printed: string) {
    run.type("/s\r");
    await shown(run, /esc close[^\n]*$/);
    run.type(`${key}\r`);
    await shown(run, new RegExp(`› /s\\n(?![\\s\\S]*› /s)[\\s\\S]*${printed}[\\s\\S]*› ${ASKS}$`));
  }
  async function paged() {
    run.type("\x0f");
    const page = await shown(run, /^Details\n/);
    run.type("\x0f");
    await until(() => !run.display().startsWith("Details") || undefined);
    return page;
  }

  await choose("\x1b[B", "seen 1: older");
  const older = await paged();
  expect([occurrences(older, "› older question"), occurrences(older, "› newer question")]).toEqual([1, 0]);
  await choose("\x1b[A", "seen 1: newer");
  const back = await paged();
  expect([occurrences(back, "› older question"), occurrences(back, "› newer question")]).toEqual([0, 1]);
  await send("/new", "new session");
  expect(await paged()).not.toContain("question");
  await leave(run);
});

test("a single run prints nothing of the conversation", async () => {
  await project.run("report", ["first question"]);
  const run = chat(["second"], "report");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).not.toContain("› first question");
  expect(run.display()).not.toContain("seen 1");
});

test("the output of earlier turns is folded in the chat and whole on the ctrl+o page", async () => {
  await project.run("command", ["count"]);
  const run = chat();
  await run.shows(ASKS);
  const folded = run.display();
  expect(folded).toContain("● Ran printf 'one\\ntwo\\n' ✓\n\nDone with it.");
  expect(folded).not.toContain("│ one");
  run.type("\x0f");
  await shown(run, "│ one\n│ two");
  run.type("\x0f");
  await shown(run, folded.slice(-60));
  expect(run.display()).toBe(folded);
  await leave(run);
});

test("the thinking of earlier turns is on the ctrl+o page only", async () => {
  await project.run("think", ["why"]);
  const run = chat();
  await run.shows(ASKS);
  expect(run.display()).not.toContain("First I look.");
  run.type("\x0f");
  await shown(run, "› why\n\nFirst I look.\n\nThen I answer.\n\nThe answer.");
  run.type("\x0f");
  await leave(run);
});

test("a ! command of yours is in the conversation", async () => {
  await project.run("report", ["!", "echo mine"]);
  const run = chat();
  await run.shows(ASKS);
  expect(run.display()).toContain("● You ran echo mine · exit 0\n│ mine\n");
  await leave(run);
});

test("escape sequences in stored text do not reach the terminal", async () => {
  await project.run("report", ["earlier"]);
  await addExchanges(project, [{ sent: "a\x1b]0;owned\x07b", answer: "c\x1b[2Jd\x1b]0;owned\x07" }]);
  const run = chat();
  await run.shows(ASKS);
  expect(run.display()).toContain("› ab\n\ncd");
  expect(run.raw()).not.toContain("owned");
  const { stdout } = await project.run("report", ["history"]);
  expect(stdout).toContain("› ab\ncd\n");
  expect(stdout).not.toContain("\x1b");
  await leave(run);
});

test("an answer that you stopped is printed as far as it came", async () => {
  await project.run("report", ["earlier"]);
  await addExchanges(project, [{ sent: "long one", answer: "it starts like", stopReason: "aborted" }]);
  const run = chat();
  await run.shows(ASKS);
  expect(run.display()).toContain("› long one\n\nit starts like\n");
  await leave(run);
});

test("when the conversation cannot be read, an opened task still shows what it works on", async () => {
  const started = chat(["-b", "go"], "held");
  expect(await started.child.exited).toBe(0);
  await until(() => existsSync(join(project.folder, "requests")) || undefined);
  const log = join(await sessionOf(project), "main.jsonl");
  await chmod(log, 0o000);
  const opened = startInTerminal(project, ["tasks"], {});
  await opened.shows("↑↓ select");
  opened.type("\r");
  await shown(opened, "could not be printed");
  await chmod(log, 0o600);
  await Bun.write(join(project.folder, "go"), "");
  await opened.shows(ASKS);
  expect(opened.display()).toContain("› go\n\nsmall has seen 1: go");
  await leave(opened);
  await project.run("report", ["tasks", "stop", "1"]);
});

function piped(reader: string) {
  const script = `"$0" "$1" history | ${reader}; echo "exit \${PIPESTATUS[0]}" >&2`;
  const faux = join(import.meta.dir, "..", "support", "faux-cli.ts");
  const options = { cwd: project.folder, env: project.env("report") };
  return finished(
    Bun.spawn(["bash", "-c", script, process.execPath, faux], { ...options, stdout: "pipe", stderr: "pipe" }),
  );
}

test.each(["head -1", "true"])("history larger than the pipe that is read by `%s` ends quietly", async (reader) => {
  await project.run("report", ["earlier"]);
  await addExchanges(project, [{ sent: "long", answer: "a line\n".repeat(60_000) }]);
  expect((await piped(reader)).stderr).toBe("exit 141\n");
});

const linesAbove = (screen: string) => screen.split("\n").length;

test("one answer longer than the cut is cut inside, at its last lines", async () => {
  await project.run("report", ["earlier"]);
  const answer = Array.from({ length: 10_000 }, (_, index) => `- item ${index}`).join("\n");
  await addExchanges(project, [{ sent: "long", answer }]);
  const run = chat(["-i"], "chat", { columns: 80, rows: 40 });
  await run.shows(ASKS);
  const screen = run.display();
  expect(linesAbove(screen)).toBeLessThan(2010);
  expect(screen).toContain("Earlier: 3 messages · /history");
  expect(screen).toContain("item 9999\n");
  expect(screen).not.toContain("item 100\n");
  await leave(run);
});

test("! commands of yours are places where the cut can be", async () => {
  await project.run("report", ["earlier"]);
  await addCommandsOfYours(
    project,
    Array.from({ length: 3000 }, (_, index) => `echo ${index}`),
  );
  const run = chat(["-i"], "chat", { columns: 80, rows: 40 });
  await run.shows(ASKS);
  const screen = run.display();
  expect(linesAbove(screen)).toBeLessThan(2010);
  expect(screen).toMatch(/Earlier: \d+ messages · \/history\n\n● You ran echo \d+ · exit 0\n/);
  await leave(run);
});

test("history in a script has the output of your ! commands", async () => {
  await project.run("report", ["!", "echo mine; echo again"]);
  const { stdout } = await project.run("report", ["history"]);
  expect(stdout).toContain("● You ran echo mine; echo again · exit 0\n│ mine\n│ again\n");
});

test.each(["history", "sessions"])(
  "/%s typed during a run of yours is sent to the agent, as other words are",
  async (word) => {
    const run = chat(["-i"], "step");
    await run.shows(ASKS);
    run.type("go\r");
    await run.shows("/ steer");
    run.type(`/${word}\r`);
    await run.shows(`› ${word} · queued`);
    await Bun.write(join(project.folder, "go"), "");
    await run.shows(`small has seen 2: ${word}`);
    await leave(run);
  },
);

test("an entry that cannot be read is skipped, and the chat says how many", async () => {
  await project.run("report", ["earlier"]);
  await addBrokenResult(project);
  const run = chat();
  await run.shows(ASKS);
  expect(run.display()).toContain("› earlier\n\nsmall has seen 1: earlier");
  expect(run.display()).toContain("⚠ 1 entry could not be read and was skipped");
  await leave(run);
  await appendFile(join(await sessionOf(project), "main.jsonl"), '{"writes":[{"type":"entry",\n');
  const { stdout, stderr } = await project.run("report", ["history"]);
  expect(stdout).toContain("› earlier\nsmall has seen 1: earlier\n");
  expect(stderr).toBe("warning: 2 entries could not be read and were skipped\n");
});

test("the rows of the subagents are in the conversation", async () => {
  await Bun.write(join(project.folder, "code.ts"), "openAgent();\n");
  await Bun.write(join(project.folder, "go"), "");
  expect((await project.run("agents", ["go"])).exitCode).toBe(0);
  const run = chat(["-i"], "report");
  await run.shows(ASKS);
  expect(run.display()).toContain("● Agents · 3 of 3 done");
  await leave(run);
});

test("c on an ended task prints its conversation", async () => {
  expect(await chat(["-b", "go"], "command").child.exited).toBe(0);
  const list = startInTerminal(project, ["tasks"], {});
  await list.shows("c continue");
  await until(async () => (await project.run("report", ["tasks"])).stdout.includes("finished") || undefined);
  list.type("c");
  await list.shows(ASKS);
  expect(list.display()).toContain("› go\n\n● Ran printf 'one\\ntwo\\n' ✓\n\nDone with it.");
  await leave(list);
});

const numbered = Array.from({ length: 700 }, (_, index) => ({ sent: `question ${index}`, answer: `reply ${index}` }));

test("a long conversation is cut at a message of yours, says how much is before, and /history prints all", async () => {
  await project.run("report", ["earlier"]);
  await addExchanges(project, numbered);
  const run = chat(["-i"], "chat", { columns: 80, rows: 40 });
  await run.shows(ASKS);
  const screen = run.display();
  const [, earlier] =
    screen.match(/\/ in [\s\S]*?alpha\/small\n\n  Earlier: (\d+) messages · \/history\n\n› question /) ?? [];
  const first = Number(screen.match(/› question (\d+)/)![1]);
  expect(Number(earlier)).toBe(2 + 2 * first);
  const lines = screen.split("\n").length;
  expect(lines).toBeGreaterThan(1990);
  expect(lines).toBeLessThan(2010);
  expect(screen).not.toContain("› earlier");
  run.type("/history\r");
  await run.shows(ASKS, 2);
  const whole = run.display();
  expect(whole).toContain("› earlier\n\nsmall has seen 1: earlier\n\n\n› question 0\n\nreply 0");
  expect(occurrences(whole, "› question 699\n")).toBe(2);
  await leave(run);
});

test("history in a script prints the whole conversation as plain text on stdout", async () => {
  await project.run("command", ["count"]);
  const { stdout, stderr, exitCode } = await project.run("report", ["history"]);
  expect(stderr).toBe("");
  expect(stdout).toBe("› count\ntool bash printf 'one\\ntwo\\n'\nDone with it.\n");
  expect(exitCode).toBe(0);
});

test("history at a terminal prints the conversation and ends", async () => {
  await project.run("report", ["say **bold** words"]);
  const run = chat(["history"], "report");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toBe("› say **bold** words\n\nsmall has seen 1: say bold words");
});

test("history of the global conversation, and of a folder without one", async () => {
  await project.run("report", ["g", "everywhere"]);
  const none = await project.run("report", ["history"]);
  expect(none).toMatchObject({ stdout: "", stderr: "No sessions in this folder yet. Start one with / <prompt>.\n" });
  expect((await project.run("report", ["g", "history"])).stdout).toBe("› everywhere\nsmall has seen 1: everywhere\n");
});

test("what was before a compaction is printed too, with the line of the compaction between", async () => {
  const compacting = [process.execPath, join(import.meta.dir, "..", "support", "compact-cli.ts")];
  const run = (args: string[]) =>
    finished(
      Bun.spawn([...compacting, ...args], {
        cwd: project.folder,
        env: project.env("report"),
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
  await run(["watch"]);
  await run(["again"]);
  expect((await run(["compact"])).stderr).toContain("Compacted");
  const { stdout } = await run(["history"]);
  expect(stdout).toStartWith("› watch\n");
  expect(stdout).toMatch(/Heard again\nCompacted[^\n]*\n$/);
});

test("a task that still works shows the conversation before it, and goes on live without a gap or a double", async () => {
  const run = chat(["-i"], "second");
  await run.shows(ASKS);
  run.type("before\r");
  await run.shows("small has seen 1: before");
  await run.shows(ASKS, 2);
  run.type("hello\r");
  await run.shows("Running");
  run.type("\x02");
  expect(await run.child.exited).toBe(0);
  const opened = startInTerminal(project, ["tasks"], {});
  await opened.shows("↑↓ select");
  opened.type("\r");
  await shown(opened, "Running");
  await Bun.write(join(project.folder, "go"), "");
  await opened.shows(ASKS);
  const screen = opened.display();
  expect(screen).toMatch(/› before\n\nsmall has seen 1: before\n\n\n› hello\n\n● Ran while/);
  expect(occurrences(screen, "› before")).toBe(1);
  expect(occurrences(screen, "› hello")).toBe(1);
  expect(occurrences(screen, "● Ran while")).toBe(1);
  expect(occurrences(screen, "small has seen 2: hello")).toBe(1);
  await leave(opened);
});
