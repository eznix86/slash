import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { createProject, finished, readUntil } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);
let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

function piped(args: string[], text: string) {
  const env = project.env("report");
  const options = { cwd: project.folder, env, stdin: new Blob([text]), stdout: "pipe", stderr: "pipe" } as const;
  return finished(Bun.spawn([...project.command, ...args], options));
}

test("new runs in a new session, and says so on the first line", async () => {
  await project.run("report", ["first"]);
  const { stdout, stderr } = await project.run("report", ["new", "second"]);
  expect(stdout).toBe("small has seen 1: second\n");
  expect(stderr.split("\n")[0]).toBe(`/ in ${project.folder} · alpha/small · new session`);
  expect((await piped(["new"], "third\n")).stdout).toBe("small has seen 1: third\n");
  expect(await project.sessions()).toHaveLength(3);
});

test("new alone opens the chat in a new session", async () => {
  await project.run("report", ["first"]);
  const run = startInTerminal(project, ["n"], { FAUX_SCRIPT: "chat" });
  await run.shows("Ask anything");
  run.type("second\r");
  await run.shows("small has seen 1: second");
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("· alpha/small · new session");
});

test("without a terminal, a word that would open the chat fails as -i does", async () => {
  const child = Bun.spawn([...project.command, "new"], {
    cwd: project.folder,
    env: project.env("report"),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(await readUntil(child.stderr, "\n")).toBe("/: / -i needs a terminal for both the keyboard and stderr\n");
  expect(await child.exited).toBe(1);
});

test("the global conversation is one for every folder, apart from the folder's own", async () => {
  const other = join(project.root, "other");
  await Bun.write(join(other, "keep"), "");
  await project.run("report", ["mine"]);
  expect((await project.run("report", ["g", "one"])).stdout).toBe("small has seen 1: one\n");
  const second = await project.run("report", ["global", "two"], await realpath(other));
  expect(second.stdout).toBe("small has seen 2: two\n");
  expect(second.stderr.split("\n")[0]).toBe(`/ global in ${other} · alpha/small`);
  expect((await piped(["g", "explain"], "piped")).stdout).toBe("small has seen 3: explain\n\npiped\n");
  expect((await project.run("report", ["again"])).stdout).toBe("small has seen 2: again\n");
  expect((await project.run("report", ["g", "new", "fresh"])).stdout).toBe("small has seen 1: fresh\n");
});

test("a global run works in the present folder, with its instructions", async () => {
  const other = join(project.root, "other");
  await Bun.write(join(other, "AGENTS.md"), "marker-other");
  await Bun.write(join(project.folder, "AGENTS.md"), "marker-project");
  await Bun.write(join(project.home, "AGENTS.md"), "marker-home");
  await project.run("report", ["g", "start here"]);

  const moved = await project.run("where", ["g", "where am I"], other);
  expect(moved.exitCode).toBe(0);
  expect((await Bun.file(join(other, "where.txt")).text()).trim()).toBe(other);

  const told = (await project.run("system", ["g", "what were you told"], other)).stdout;
  expect(told.lastIndexOf(`working in ${other}`)).toBeGreaterThan(told.lastIndexOf(`working in ${project.folder}`));
  expect(told.lastIndexOf("marker-other")).toBeGreaterThan(told.lastIndexOf("marker-project"));
  expect(told).toContain("marker-home");
});

test("a global run does not hold the folder, and a second global run is refused", async () => {
  const first = project.start("hang", ["g", "wait"]);
  try {
    await readUntil(first.stderr, "model called");
    expect((await project.run("report", ["mine"])).exitCode).toBe(0);
    const second = await project.run("report", ["g", "me too"]);
    expect(second.stderr).toContain("/: Another run is already working in the global conversation");
  } finally {
    first.kill("SIGKILL");
    await first.exited;
  }
});
