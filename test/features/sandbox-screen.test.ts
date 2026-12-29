import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { blockedList } from "~/sandbox/blocked-list.ts";
import { folderName } from "~/sessions/folder.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => (project = await createProject()));
afterEach(() => project.remove());

const FILE = "/nowhere/someone/notes.txt";
const SECRET = "/nowhere/someone/private.key";

const own = () => join(project.home, folderName(project.folder));
const list = () => blockedList(own());
const places = async () => (await list().load()).entries.map(({ place }) => place);
const rulesOf = async (folder: string) => Bun.file(join(folder, "sandbox.json")).json();

async function blocked() {
  await list().add({ kind: "write", place: FILE, command: `echo hi > ${FILE}`, task: 2 }, Date.now() - 1000);
  await list().add({ kind: "connect", place: "api.example.com", command: "curl https://api.example.com" });
}

async function open(args = ["sandbox"], env: Record<string, string> = {}, size = { columns: 100, rows: 30 }) {
  const run = startInTerminal(project, args, env, size);
  await run.shows("esc close");
  return {
    ...run,
    async until(expected: string) {
      while (!run.display().includes(expected)) await Bun.sleep(20);
    },
    async settles() {
      await Bun.sleep(350);
    },
    async close() {
      run.type("\x1b");
      expect(await run.child.exited).toBe(0);
    },
  };
}

const DOWN = "\x1b[B";

test("the switch, the blocked places and the rules are on one screen, with the keys of the row", async () => {
  await blocked();
  await Bun.write(join(project.home, "sandbox.json"), '{"sites":{"allow":["a.test"]}}');
  await Bun.write(join(own(), "sandbox.json"), '{"files":{"hide":["/nowhere/someone/kept"]}}');
  const run = await open();
  const shown = run.display();
  expect(shown).toContain("› Sandbox");
  expect(shown).toContain("off");
  expect(shown).toContain("no effect while the sandbox is off");
  expect(shown).toContain("Blocked, waiting for you\n  api.example.com");
  expect(shown).toContain("task 2 · now · echo hi");
  expect(shown).toMatch(/Sites\n {2}a\.test +allowed · everywhere/);
  expect(shown).toMatch(/Files\n {2}\/nowhere\/someone\/kept +hidden · this folder/);
  expect(shown).toContain("enter change");
  run.type(DOWN);
  await run.until("f this folder · g everywhere · d deny · x forget");
  await run.close();
});

test("enter goes to the next switch", async () => {
  const run = await open();
  for (const [mode, shown] of [
    ["on", "Sandbox  on"],
    ["background", "background jobs only"],
    ["off", "Sandbox  off"],
  ]) {
    run.type("\r");
    await run.until(shown!);
    expect((await project.read("settings.json")).sandbox).toBe(mode);
  }
  await run.close();
});

test("blocked starts at the first blocked row, and f and g write the rule and take it off the list", async () => {
  await blocked();
  const run = await open(["blocked"]);
  expect(run.display()).toContain("› api.example.com");
  run.type("f");
  await run.until("Allowed api.example.com in this folder");
  expect(await rulesOf(own())).toEqual({ sites: { allow: ["api.example.com"] } });
  await run.settles();
  run.type("g");
  await run.until(`Allowed ${FILE} everywhere`);
  expect(await rulesOf(project.home)).toEqual({ files: { write: [FILE] } });
  expect(await places()).toEqual([]);
  await run.close();
});

test("d denies everywhere, a file by hiding it, and x forgets", async () => {
  await blocked();
  await list().add({ kind: "connect", place: "b.test", command: "curl" }, 1);
  const run = await open(["blocked"]);
  run.type("d");
  await run.until("Denied api.example.com everywhere");
  await run.settles();
  expect(run.display()).toContain("d hide");
  run.type("d");
  await run.until(`Hidden everywhere: ${FILE}. The agent cannot read it either`);
  expect(run.display()).toMatch(/\n\nHidden everywhere:/);
  expect(await rulesOf(project.home)).toEqual({ sites: { deny: ["api.example.com"] }, files: { hide: [FILE] } });
  await run.until("› b.test");
  await run.settles();
  run.type("x");
  while ((await places()).length > 0) await Bun.sleep(20);
  await run.close();
});

test("a rule moves between this folder and everywhere, and goes after x twice", async () => {
  await Bun.write(join(project.home, "sandbox.json"), '{"sites":{"allow":["a.test"]}}');
  const run = await open();
  run.type(DOWN);
  await run.until("f this folder · x twice removes");
  run.type("f");
  await run.until("allowed · this folder");
  expect(await rulesOf(own())).toEqual({ sites: { allow: ["a.test"] } });
  expect(await rulesOf(project.home)).toEqual({ sites: { allow: [] } });
  await run.settles();
  run.type("x");
  await run.until("press x again to remove");
  await Bun.sleep(200);
  run.type("x");
  await run.until("Removed a.test");
  expect(await rulesOf(own())).toEqual({ sites: { allow: [] } });
  await run.close();
});

test("an earlier g of the sandbox is shown and can be removed, another one is left alone", async () => {
  const kept = [
    { key: "sandbox site g.test", covers: "site g.test" },
    { key: "bash ls", covers: "ls" },
  ];
  await Bun.write(join(project.home, "allowed.json"), JSON.stringify(kept));
  const run = await open();
  expect(run.display()).toContain("g.test");
  run.type(`${DOWN}x`);
  await Bun.sleep(200);
  run.type("x");
  await run.until("Removed g.test");
  expect(await project.read("allowed.json")).toEqual([kept[1]!]);
  await run.close();
});

test("a blocked secret says that it asks when you are there, and offers no allow", async () => {
  await list().add({ kind: "read", place: SECRET, command: "cat" });
  const run = await open(["blocked"]);
  expect(run.display()).toContain("asks when you are there");
  expect(run.display()).not.toContain("always shut");
  expect(run.display()).toContain("↑↓ select · d hide · x forget · esc close");
  run.type("f");
  run.type("g");
  await Bun.sleep(200);
  expect(await Bun.file(join(project.home, "sandbox.json")).exists()).toBe(false);
  await run.close();
});

test("a damaged file is named, and nothing offers to write over it", async () => {
  await blocked();
  await Bun.write(join(project.home, "sandbox.json"), "{");
  const run = await open(["blocked"]);
  expect(run.display().replace(/\s+/g, " ")).toContain("sandbox.json: it is not valid JSON");
  expect(run.display()).toContain("↑↓ select · f this folder · x forget · esc close");
  run.type("g");
  run.type("d");
  await Bun.sleep(200);
  expect(await Bun.file(join(project.home, "sandbox.json")).text()).toBe("{");
  await run.close();
});

test("a narrow and short window keeps the selected row and its keys, without color", async () => {
  await blocked();
  const run = await open(["blocked"], { NO_COLOR: "1" }, { columns: 30, rows: 10 });
  expect(run.display()).toContain("› …example.com");
  expect(run.display()).toContain("f this folder");
  expect(
    run
      .display()
      .split("\n")
      .every((line) => Bun.stringWidth(line) <= 30),
  ).toBe(true);
  expect(run.raw()).not.toMatch(/\x1b\[[\d;]*38;/);
  run.type(DOWN);
  await run.until("› …one/notes.txt");
  await run.close();
});

test.each([
  ["a pipe", {}],
  ["TERM=dumb", { TERM: "dumb" }],
])("%s gets lines with tabs, and blocked prints only the blocked ones", async (name, env) => {
  await blocked();
  await Bun.write(join(project.home, "sandbox.json"), '{"files":{"write":["/nowhere/someone/shared"]}}');
  const lines = ["connect\tapi.example.com\tblocked\tthis folder\t1", `write\t${FILE}\tblocked\ttask 2\t1`];
  if (name === "a pipe") {
    expect((await project.run("report", ["sandbox"])).stdout).toBe(
      ["sandbox\t\toff\t\t", ...lines, "file\t/nowhere/someone/shared\tcan write\teverywhere\t", ""].join("\n"),
    );
    expect((await project.run("report", ["blocked"])).stdout).toBe(`${lines.join("\n")}\n`);
    return;
  }
  const run = startInTerminal(project, ["blocked"], env);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("api.example.com");
  expect(run.screen()).not.toContain("esc close");
});

test("sandbox with a mode sets the switch, and more words go to the agent", async () => {
  expect((await project.run("report", ["sandbox", "background"])).stderr).toContain("sandbox: background");
  expect((await project.saved()).sandbox).toBe("background");
  const { stdout } = await project.run("report", ["sandbox", "is", "broken,", "why?"]);
  expect(stdout).toContain("sandbox is broken, why?");
});

test("the settings row and the chat word open the screen", async () => {
  const run = startInTerminal(project, ["-i"], { FAUX_SCRIPT: "chat" });
  await run.shows("Ask anything");
  run.type("/sandbox\r");
  await run.shows("enter change");
  run.type("\x1b");
  await Bun.sleep(200);
  run.type("/settings\r");
  await run.shows("Cost limit per answer");
  const settings = () =>
    run
      .display()
      .split("\n")
      .findLast((line) => line.startsWith("›"));
  while (!settings()?.includes("Sandbox")) {
    run.type(DOWN);
    await Bun.sleep(30);
  }
  run.type("\r");
  await run.shows("enter change", 2);
  run.type("\x1b");
  await Bun.sleep(200);
  run.type("\x1b");
  await Bun.sleep(200);
  run.type("\x1b");
  await run.child.exited;
});

test("a place that your own rules shut can not be asked about either", async () => {
  await list().add({ kind: "connect", place: "a.test", command: "curl" });
  await Bun.write(join(project.home, "sandbox.json"), '{"sites":{"deny":["a.test"]}}');
  const run = await open(["blocked"]);
  expect(run.display()).toContain("always shut");
  await run.close();
});

test("a path that only the command named needs f twice, and says what else is known", async () => {
  await list().add({ kind: "write", place: FILE, command: "cp a b", unchecked: true, isFolder: true });
  await list().add({ kind: "connect", place: "a.test", command: "", among: 2 }, 1);
  const run = await open(["blocked"]);
  expect(run.display()).toContain("whole folder · named by the command, not checked");
  expect(run.display()).toContain("one of 2 commands");
  run.type("f");
  await run.until("press f again to allow");
  expect(await Bun.file(join(own(), "sandbox.json")).exists()).toBe(false);
  await Bun.sleep(200);
  run.type("f");
  await run.until("in this folder");
  expect(await rulesOf(own())).toEqual({ files: { write: [FILE] } });
  await run.close();
});

test("g settings opens the sandbox screen of the global conversation", async () => {
  await blockedList(join(project.home, "_global")).add({ kind: "connect", place: "global.test", command: "curl" });
  const run = startInTerminal(project, ["g", "settings"], { FAUX_SCRIPT: "chat" });
  await run.shows("Cost limit per answer");
  while (!run.display().includes("› Sandbox")) {
    run.type(DOWN);
    await Bun.sleep(30);
  }
  run.type("\r");
  await run.shows("global.test");
  run.type("\x1b");
  await Bun.sleep(200);
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
});
