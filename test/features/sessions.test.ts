import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);
let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

async function listed(args = ["sessions"]) {
  const { stdout, exitCode } = await project.run("report", args);
  expect(exitCode).toBe(0);
  return stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"));
}

async function twoSessions() {
  await project.run("report", ["\x1b[31mfix\tthe login\x1b[0m\nwith care"]);
  await project.run("report", ["new", "write docs"]);
}

test("without a terminal the list is plain: id, title, time, messages and current", async () => {
  await twoSessions();
  const [newest, oldest] = await listed();
  const ids = (await project.sessions()).sort();
  expect(newest).toEqual([ids[1]!, "write docs", expect.stringMatching(/^\d{4}-.*Z$/), "2", "current"]);
  expect(oldest).toEqual([ids[0]!, "fix the login", expect.stringMatching(/^\d{4}-.*Z$/), "2"]);
});

test("a chosen session is continued until a new one starts, and a gone one falls back", async () => {
  await twoSessions();
  const run = startInTerminal(project, ["s"]);
  await run.shows("Sessions\r\n");
  expect(run.display()).toContain("› write docs      just now · 2 messages   current");
  expect(run.display()).toContain("  fix the login   just now · 2 messages");
  run.type("\x1b[B\r");
  expect(await run.child.exited).toBe(0);

  expect((await project.run("report", ["more"])).stdout).toBe("small has seen 2: more\n");
  expect((await listed()).map((row) => [row[1], row[4] ?? ""])).toEqual([
    ["fix the login", "current"],
    ["write docs", ""],
  ]);

  const [chosen] = (await project.sessions()).sort();
  await rm(join(project.home, folderName(project.folder), chosen!), { recursive: true });
  expect((await project.run("report", ["back"])).stdout).toBe("small has seen 2: back\n");

  await project.run("report", ["new", "third"]);
  expect((await project.run("report", ["fourth"])).stdout).toBe("small has seen 2: fourth\n");
});

test("--session uses one session for this run only, and an unknown id is an error", async () => {
  await twoSessions();
  const [first] = (await project.sessions()).sort();
  expect((await project.run("report", ["--session", first!, "again"])).stdout).toBe("small has seen 2: again\n");
  expect((await project.run("report", ["next"])).stdout).toBe("small has seen 2: next\n");

  const unknown = await project.run("report", ["--session", "../x", "go"]);
  expect(unknown.exitCode).toBe(1);
  expect(unknown.stderr).toContain("/: Unknown session: ../x. See / sessions.\n");
});

test("the global sessions are listed apart, and listing needs no lock", async () => {
  await project.run("report", ["g", "about monads"]);
  const holder = startInTerminal(project, ["-i"], { FAUX_SCRIPT: "chat" });
  await holder.shows("Ask anything");
  expect(await listed()).toEqual([["No sessions in this folder yet. Start one with / <prompt>."]]);
  expect((await listed(["g", "s"])).map((row) => row[1])).toEqual(["about monads"]);
  holder.type("\x1b");
  await holder.child.exited;
  const directory = await readdir(join(project.home, "_global"));
  expect(directory).not.toContain("folder");
});
