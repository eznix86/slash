import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { createToolGroup, type ToolCall } from "~/console/components/tool-group.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { createProject, finished } from "~test/support/project.ts";

setDefaultTimeout(20_000);

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

const run = async (script: string, prompt = "go") => {
  const env = { ...project.env(script), SHELL: "/bin/sh", HOME: project.root, PYTHON_BASIC_REPL: "1" };
  const child = Bun.spawn([...project.command, prompt], {
    cwd: project.folder,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  return finished(child);
};

test("the agent opens a REPL, types in it, reads the screen and closes it", async () => {
  const { stdout, stderr } = await run("repl");
  expect(stdout).toContain(
    "t1 · python3 -q · running · 100 x 30\nScreen:\n>>> print(6 * 7)\n42\n>>>\nCursor: row 3, column 5",
  );
  expect(stdout).toContain('"never written" did not appear within 1s');
  expect(stdout).toContain("t1 · python3 -q · ended · exit 0");
  expect(stdout).toContain("t1 is closed. Its program had ended with exit 0.");
  expect(stderr).toContain("Opened a terminal t1 · python3 -q");
  expect(stderr).toContain("Typed in t1 · print(6 * 7)");
  expect(stderr).toContain("Closed t1 · exit 0");
});

test("typing is refused while the program hides what is typed", async () => {
  const { stdout } = await run("secret");
  expect(stdout).toContain("t1 hides what is typed, so it asks for a password or another secret. Do not type it.");
  expect(stdout).not.toContain("guess\n");
});

test("a run ends its terminals, and the next run of the conversation tells the agent they are gone", async () => {
  expect((await run("leftopen")).stdout).toContain("t1 · echo up; cat · running");
  const { stdout } = await run("heard", "again");
  expect(stdout).toContain("Your terminals t1 (echo up; cat) are gone: their programs were ended.");
});

test("terminals opened at once get their own names, and a fourth is refused", async () => {
  const { stdout } = await run("crowd");
  const opened = [...stdout.matchAll(/(t\d) · echo \w; cat · running/g)].map(([, name]) => name);
  expect(opened.toSorted()).toEqual(["t1", "t2", "t3"]);
  expect(stdout).toContain("3 terminals are open already: t1, t2, t3. Close one first.");
});

test("the rows name what was done, and ctrl+o shows the screen as the agent saw it", () => {
  const details = { shown: false };
  const group = createToolGroup(createPalette({ NO_COLOR: "1" }), { details });
  const rows = () => group.block.rows(80).map((row) => row.text);
  const call = (id: string, args: Record<string, unknown>, subject?: string): ToolCall => ({
    id,
    name: "terminal",
    args,
    subject,
    output: { text: "Screen:\n>>> 1", droppedLines: 0 },
    state: "done",
  });
  group.record(call("1", { action: "open", command: "python3" }, "t1 · python3"));
  expect(rows()).toEqual(["● Opened a terminal t1 · python3"]);
  group.block.freeze();
  group.record(call("2", { action: "type", id: "t1", text: "print(1+1)", keys: ["enter"] }, "t1 · python3"));
  expect(rows()).toEqual(["● Typed in t1 · print(1+1)"]);
  details.shown = true;
  expect(rows()).toEqual(["● Typed in t1 · print(1+1)", "│ Screen:", "│ >>> 1"]);
  details.shown = false;
  group.block.freeze();
  group.record(call("3", { action: "close", id: "t1" }, "t1 · exit 0"));
  expect(rows()).toEqual(["● Closed t1 · exit 0"]);
});

test("a password prompt that follows the first line gets nothing", async () => {
  const { stdout } = await run("twoLines");
  expect(stdout).toContain(
    "Stopped before the end: t1 now asks for a password or another secret, and the rest was not typed.",
  );
  expect(stdout).not.toContain("len=5");
});

test("ctrl+c is typed at a prompt that hides what is typed", async () => {
  const { stdout } = await run("interrupted");
  expect(stdout).not.toContain("Do not type it");
  expect(stdout).toContain("ended · exit 130");
});
