import { expect, setDefaultTimeout, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { saveHostAddress } from "~/sessions/host-address.ts";
import { tryLock } from "~/support/lock.ts";
import { serveMessages } from "~/support/socket-messages.ts";
import { PROTOCOL_VERSION, readRequest } from "~/tasks/protocol.ts";
import { openTaskStore } from "~/tasks/store.ts";
import { until } from "~test/support/background.ts";
import { commandPid } from "~test/support/hosted.ts";
import { type Tab, useTabs } from "~test/support/tabs.ts";

setDefaultTimeout(60_000);
const { project: newProject, tab: newTab } = useTabs();
const ESCAPE = "\x1b";
const DOWN = "\x1b[B";

async function twoTabs() {
  const project = await newProject();
  const [left, right] = [await newTab(project, "left"), await newTab(project, "right")];
  return { project, left, right };
}

test("each tab goes on in its own conversation, and a closed one is taken up by the next tab", async () => {
  const { project, left, right } = await twoTabs();
  expect((await left.run("s fix the login")).screen).toContain("small has seen 1: fix the login");
  expect((await right.run("s write docs")).screen).toContain("small has seen 1: write docs");
  const again = (await left.run("s and test it")).screen;
  expect(again).toContain("small has seen 2: and test it");
  expect(again).not.toContain("continues");
  expect((await right.run("s shorter")).screen).toContain("small has seen 2: shorter");

  left.child.kill("SIGKILL");
  await left.child.exited;
  const next = await newTab(project, "third");
  const taken = (await next.run("s more")).screen;
  expect(taken).toContain('continues "fix the login"');
  expect(taken).toContain("small has seen 3: more");
});

test("piped output has the answer alone, and the line that names the conversation stays on the screen", async () => {
  const project = await newProject();
  await project.run("report", ["fix the login"]);
  const only = await newTab(project, "only");
  const { screen } = await only.run("s more > answer.txt");
  expect(screen).toContain('continues "fix the login"');
  expect(await Bun.file(join(project.folder, "answer.txt")).text()).toBe("small has seen 2: more\n");
});

test("two tabs that start at the same moment never take the same session", async () => {
  const { project, left, right } = await twoTabs();
  await project.run("report", ["earlier"]);
  const [one, two] = [left.start("s from the left > left.txt"), right.start("s from the right > right.txt")];
  await one();
  await two();
  const read = (file: string) => Bun.file(join(project.folder, file)).text();
  const answers = [await read("left.txt"), await read("right.txt")];
  expect(answers.map((answer) => answer.slice(0, "small has seen 1".length)).sort()).toEqual([
    "small has seen 1",
    "small has seen 2",
  ]);
  expect(await project.sessions()).toHaveLength(2);
});

test("enter takes the session of a tab that waits at its shell, which then follows the rule of a new tab", async () => {
  const { left, right } = await twoTabs();
  expect((await left.run("s fix the login")).screen).not.toContain("new session");
  expect((await right.run("s write docs")).screen).toContain("· new session");
  const list = right.start("s sessions");
  expect(await right.shows("esc close")).toMatch(/fix the login +just now · other tab/);
  right.type(`${DOWN}\r`);
  expect((await list()).screen).toContain("Current session: fix the login");
  expect((await right.run("s here now")).screen).toContain("small has seen 2: here now");

  const moved = (await left.run("s where am i")).screen;
  expect(moved).toContain('continues "write docs"');
  expect(moved).toContain("small has seen 2: where am i");
});

test("enter brings an open chat here, and the other tab says that it moved", async () => {
  const { left, right } = await twoTabs();
  await left.run("s fix the login");
  const chat = left.start("s -i");
  await left.shows("Ask anything");
  await right.run("s write docs");
  const list = right.start("s sessions");
  await right.shows("other tab");
  right.type(`${DOWN}\r`);
  const closed = await chat();
  expect(closed.screen).toContain("Moved to another tab");
  expect(closed.exit).toBe(0);
  expect((await list()).screen).toContain("Current session: fix the login");
  expect((await right.run("s here now")).screen).toContain("small has seen 2: here now");
});

async function sentAway() {
  const { project, left, right } = await twoTabs();
  const run = left.start("FAUX_SCRIPT=survivor s go");
  await commandPid(project);
  left.type("\x02");
  await run();
  return { project, left, right };
}

const release = async ({ folder }: { folder: string }) => writeFile(join(folder, "go"), "");

test("a session of the tab that works elsewhere gives a choice, and esc starts nothing", async () => {
  const { project, left } = await sentAway();
  const asked = left.start("s more");
  await left.shows('"go" is working in another tab');
  expect(left.since()).toContain("› Open it here");
  expect(left.since()).toContain("Start a new session");
  left.type(ESCAPE);
  const done = await asked();
  expect(done.exit).toBe(0);
  expect(done.screen).not.toContain("small has seen");

  const piped = await left.run("s more > out.txt");
  expect(piped.screen).toContain("Another run is already working");
  expect(piped.exit).toBe(1);

  const fresh = left.start("s aside");
  await left.shows("Open it here");
  left.type(`${DOWN}\r`);
  expect((await fresh()).screen).toContain("small has seen 1: aside");
  await release(project);
});

test("open it here goes on in the conversation that works", async () => {
  const { project, left } = await sentAway();
  const opened = left.start("s and then");
  await left.shows("Open it here");
  left.type("\r");
  await left.shows("Running");
  await release(project);
  await left.shows("small has seen 2: and then");
  await left.shows("Ask anything");
  left.type(ESCAPE);
  expect((await opened()).exit).toBe(0);
});

test("enter on a working session of another tab brings its run here without stopping it", async () => {
  const { project, left, right } = await twoTabs();
  const run = left.start("FAUX_SCRIPT=survivor s go");
  await commandPid(project);
  const list = right.start("s sessions");
  expect(await right.shows("esc close")).toContain("working · other tab");
  right.type("\r");
  const moved = await run();
  expect(moved.screen).toContain("Moved to another tab");
  expect(moved.exit).toBe(0);
  await right.shows("Running");
  await release(project);
  await right.shows("Ask anything");
  right.type(ESCAPE);
  expect((await list()).exit).toBe(0);
});

test("the global conversation has its own session in each tab", async () => {
  const { left, right } = await twoTabs();
  await left.run("s g about monads");
  await right.run("s g about functors");
  expect((await left.run("s g more")).screen).toContain("small has seen 2: more");
  expect((await left.run("s g history")).screen).toContain("about monads");
});

test("enter on the conversation of an open chat keeps the chat", async () => {
  const project = await newProject();
  const tab = await newTab(project, "only");
  await tab.run("s fix the login");
  const chat = tab.start("s -i");
  await tab.shows("Ask anything");
  tab.type("/sessions\r");
  await tab.shows("esc close");
  tab.type("\r");
  tab.type("still here\r");
  await tab.shows("small has seen 2: still here");
  await until(() => tab.since().split("Ask anything").length > 3 || undefined);
  expect(tab.since()).not.toContain("Moved to another tab");
  tab.type(ESCAPE);
  expect((await chat()).exit).toBe(0);
});

test("enter brings the ended task of another tab's conversation here", async () => {
  const { project, left, right } = await sentAway();
  await release(project);
  await left.shows("$ ");
  const list = right.start("s sessions");
  await right.shows("other tab");
  await until(async () => right.since().includes("done") || undefined);
  right.type("\r");
  expect((await list()).screen).toContain("Current session: go");
  expect((await right.run("s here now")).screen).toContain("here now");
});

async function halfWritten(left: Tab) {
  const chat = left.start("s -i");
  await left.shows("Ask anything");
  left.type("half written");
  await left.shows("half written");
  return chat;
}

test("what was typed and not sent moves with the conversation to the chat that takes it", async () => {
  const { left, right } = await twoTabs();
  await left.run("s fix the login");
  const chat = await halfWritten(left);
  await right.run("s write docs");
  right.start("s -i");
  await right.shows("Ask anything");
  right.type("/sessions\r");
  await right.shows("other tab");
  right.type(`${DOWN}\r`);
  expect((await chat()).screen).toContain("Moved to another tab");
  await right.shows("half written");
});

test("what was typed and cannot move is shown as not sent", async () => {
  const { left, right } = await twoTabs();
  await left.run("s fix the login");
  const chat = await halfWritten(left);
  const list = right.start("s sessions");
  await right.shows("other tab");
  right.type("\r");
  expect((await chat()).screen).toContain("Not sent: half written");
  await list();
});

test("a draft typed during a run moves with the run", async () => {
  const { project, left, right } = await twoTabs();
  const chat = left.start("FAUX_SCRIPT=survivor s -i go");
  await commandPid(project);
  left.type("/half written");
  await left.shows("half written");
  right.start("s sessions");
  await right.shows("other tab");
  right.type("\r");
  expect((await chat()).screen).toContain("Moved to another tab");
  await right.shows("half written");
  await release(project);
});

test("a tab that closed leaves a conversation that went to the background to the next tab", async () => {
  const { project, left } = await sentAway();
  await release(project);
  await until(async () => ((await project.run("report", ["tasks"])).stdout.includes("finished") ? true : undefined));
  left.child.kill("SIGKILL");
  await left.child.exited;
  const next = await newTab(project, "third");
  expect((await next.run("s more")).screen).toContain('continues "go"');
});

test("an older slash that does not hand over keeps its conversation, and the tab says so", async () => {
  const { project, left, right } = await twoTabs();
  await left.run("s fix the login");
  const [id] = await project.sessions();
  const session = join(project.home, folderName(project.folder), id!);
  using _lock = tryLock(`${session}.lock`);
  const socket = openTaskStore({ directory: project.home }).newSocketPath();
  await using _host = olderHost(socket);
  saveHostAddress(session, basename(socket));

  const list = right.start("s sessions");
  await right.shows("other tab");
  right.type("\r");
  expect((await list()).screen).toContain("Still working in the other tab");

  const asked = left.start("s more");
  await left.shows("Open it here");
  left.type("\r");
  const done = await asked();
  expect(done.screen).toContain("Still working in the other tab");
  expect(done.screen).not.toContain("small has seen 2");
});

function olderHost(path: string) {
  const server = serveMessages({
    path,
    version: PROTOCOL_VERSION,
    read: readRequest,
    async handle(request) {
      if (request.kind === "move") throw new Error("Unknown request");
      return {};
    },
  });
  return { [Symbol.asyncDispose]: () => server.close() };
}
