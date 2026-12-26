import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import type { JobInfo } from "~/agent/jobs/status.ts";
import { folderName } from "~/sessions/folder.ts";
import { connectMessages, serveMessages } from "~/support/socket-messages.ts";
import { PROTOCOL_VERSION } from "~/tasks/protocol.ts";
import {
  asked,
  background,
  ended,
  hostPids,
  hostsOver,
  openFirst,
  type Project,
  release,
  type Run,
  store,
  useProjects,
  shown,
} from "~test/support/open-task.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);
const newProject = useProjects();
const ESCAPE = "\x1b";

const leave = async (run: Run) => {
  run.type(ESCAPE);
  expect(await run.child.exited).toBe(0);
};

async function listOf(project: Project, script = "chat", cwd = project.folder) {
  const run = startInTerminal({ ...project, folder: cwd }, ["tasks"], { FAUX_SCRIPT: script });
  await run.shows("↑↓ select");
  return run;
}

test("c continues an ended task, in the folder of the task", async () => {
  const project = await newProject();
  await Bun.write(join(project.folder, "AGENTS.md"), "marker-task");
  await background(project, "report");
  await ended(project);
  const other = join(project.root, "other");
  await mkdir(other);
  const run = await listOf(project, "markers", other);
  expect(run.display()).toContain("↑↓ select · enter read · c continue · x remove · esc close");
  run.type("c");
  await run.shows("Ask anything");
  expect(run.display()).toContain(`/ in ${project.folder} · alpha/small`);
  expect(run.display()).toContain("› go");
  expect(run.display()).toContain("small has seen 1: go");
  run.type("rules\r");
  await shown(run, /rules: marker-task[\s\S]*Ask anything/);
  await leave(run);
});

test("an interrupted task resumes its run when it is continued", async () => {
  const project = await newProject();
  await background(project, "held");
  await asked(project);
  process.kill(hostPids(project)[0]!, "SIGKILL");
  await hostsOver(project);
  await release(project);
  const run = await listOf(project, "report");
  run.type("c");
  await run.shows("Resuming the unfinished run");
  await run.shows("small has seen 1: go");
  await run.shows("Ask anything");
  await leave(run);
});

test("a warning from before the screen opened is shown when it opens", async () => {
  const project = await newProject();
  await mkdir(join(project.folder, "AGENTS.md"));
  await background(project, "held");
  await asked(project);
  const run = await openFirst(project);
  await run.shows("⚠");
  await run.shows("AGENTS.md");
  await release(project);
  await run.shows("Ask anything");
  await leave(run);
  await hostsOver(project);
});

test("/tasks in a chat opens a task and leaves the chat, and /b starts one in the folder", async () => {
  const project = await newProject();
  await background(project, "held");
  await asked(project);
  const run = startInTerminal(project, ["-i"], { FAUX_SCRIPT: "chat" });
  await run.shows("Ask anything");
  run.type("/b other work\r");
  await run.shows("Task 2 works in its own copy of the project: other work · / tasks to look");
  await run.shows("Ask anything", 2);
  expect(await ended(project, 2)).toMatchObject({ kind: "finished" });
  expect(store(project).read(2)).toMatchObject({ folder: project.folder, title: "other work" });
  run.type("/tasks\r");
  await shown(run, "esc back");
  run.type("\r");
  await run.shows("Thinking");
  await release(project);
  await run.shows("small has seen 1: go");
  await shown(run, /small has seen 1: go[\s\S]*Ask anything/);
  run.type("/b\r");
  await shown(run, "esc back");
  run.type("\r");
  await shown(run, /› \/b\n[\s\S]*Ask anything/);
  run.type("/new\r");
  await shown(run, /› \/new\n[\s\S]*new session[\s\S]*Ask anything/);
  expect(await ended(project)).toMatchObject({ kind: "finished" });
  await leave(run);
});

type OldHost = { state: "waiting" | "running"; jobs?: JobInfo[] };

async function oldHost(project: Project, session: string, { state, jobs = [] }: OldHost) {
  const tasks = store(project);
  const socket = tasks.newSocketPath();
  const task = tasks.create({ session, folder: project.folder, title: "old", startedAt: 0, socket: basename(socket) });
  return serveMessages({
    path: socket,
    version: 1,
    read: (body) => body as { kind: string },
    async handle({ kind }) {
      if (kind === "stop") {
        task.end({ kind: "stopped", at: 0 });
        setTimeout(() => task[Symbol.dispose](), 50);
      }
      return { state, jobs, schedules: [] };
    },
  });
}

test("opening a waiting task of an older version goes on with its conversation in this one", async () => {
  const project = await newProject();
  await project.run("report", ["earlier"]);
  const [session] = await project.sessions();
  const server = await oldHost(project, join(project.home, folderName(project.folder), session!), { state: "waiting" });
  try {
    const run = startInTerminal(project, ["tasks"], { FAUX_SCRIPT: "chat" });
    await run.shows("↑↓ select");
    run.type("\r");
    await run.shows("Ask anything");
    expect(run.display()).toContain("Task 1 ran in an older version of / and goes on in this one");
    expect(run.display()).toContain("› earlier");
    run.type("next\r");
    await run.shows("small has seen 2: next");
    await leave(run);
    expect(store(project).read(1)!.end).toMatchObject({ kind: "stopped" });
  } finally {
    await server.close();
  }
});

test("an older task opens from the list in a chat", async () => {
  const project = await newProject();
  await project.run("report", ["earlier"]);
  const [session] = await project.sessions();
  const server = await oldHost(project, join(project.home, folderName(project.folder), session!), { state: "waiting" });
  try {
    const run = startInTerminal(project, ["-i"], { FAUX_SCRIPT: "chat" });
    await run.shows("Ask anything");
    run.type("/new\r");
    await shown(run, /new session[\s\S]*Ask anything/);
    run.type("/tasks\r");
    await shown(run, "enter opens");
    run.type("\r");
    await shown(run, /Task 1 ran in an older version of \/ and goes on in this one[\s\S]*Ask anything/);
    expect(run.display()).toContain("› earlier");
    await leave(run);
  } finally {
    await server.close();
  }
});

const command: JobInfo = { id: 1, kind: "command", title: "bun run dev", startedAt: 0, isEndless: true };

test.each<[string, OldHost]>([
  ["works", { state: "running" }],
  ["runs a command", { state: "waiting", jobs: [command] }],
])("a task of an older version that %s is not stopped by opening it", async (_, host) => {
  const project = await newProject();
  const session = join(project.root, "session");
  await mkdir(session);
  const server = await oldHost(project, session, host);
  try {
    const run = await openFirst(project);
    expect(await run.child.exited).toBe(1);
    expect(run.display()).toContain("Task 1 still works in an older version of /. It opens here when that is done.");
    expect(store(project).read(1)!.end).toBeUndefined();
    expect((await project.run("report", ["tasks", "stop", "1"])).stderr).toBe("Task 1 stopped\n");
  } finally {
    await server.close();
  }
});

test("a screen that has not opened the task cannot write to it", async () => {
  const project = await newProject();
  await background(project, "held");
  await asked(project);
  const tasks = store(project);
  const connection = await connectMessages(tasks.socketPath(tasks.read(1)!.socket), PROTOCOL_VERSION);
  const write = { kind: "call", call: { name: "submit", args: [{ text: "x", delivery: "prompt" }] } };
  await expect(connection.ask(write)).rejects.toThrow("This screen has not opened the task");
  await expect(connection.ask({ kind: "call", call: { name: "submit", args: [1] } })).rejects.toThrow(
    "Unknown request",
  );
  connection.close();
  await release(project);
  await ended(project);
});
