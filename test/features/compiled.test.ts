import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { until } from "~test/support/background.ts";
import { inspectedProject, TOKEN_THIEF } from "~test/support/inspected-cli.ts";
import { compileLikeTheRelease } from "~test/support/build.ts";
import { png, pngSize } from "~test/support/pictures.ts";
import { createProject, readUntil } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

let directory: string;
let binary: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "pi-compiled-"));
  binary = join(directory, "faux-cli");
  await compileLikeTheRelease(join(import.meta.dir, "..", "support", "faux-cli.ts"), binary);
}, 120_000);
afterAll(() => rm(directory, { recursive: true, force: true }));

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject({ command: [binary] });
});
afterEach(() => project.remove());

test("compiled: the file and shell tools work, and piped stdout is the answer", async () => {
  const { stdout, exitCode } = await project.run("files", ["edit a note"]);
  expect(exitCode).toBe(0);
  expect(stdout).toContain("second draft");
  expect(await Bun.file(join(project.folder, "note.txt")).text()).toBe("second draft\n");
}, 30_000);

test("compiled: a package is fetched, read and asked about before it is installed", async () => {
  const packages = { "fancy-dates": { "2.4.1": {} } };
  const world = await inspectedProject({ packages, command: [binary] });
  try {
    const run = startInTerminal(world.project, ["go"], world.env("bun add fancy-dates"));
    await run.shows("y once");
    expect(run.screen()).toContain(TOKEN_THIEF.finding);
    run.child.kill("SIGKILL");
    await run.child.exited;
  } finally {
    await world.remove();
  }
}, 30_000);

test("compiled: a run killed mid-answer streams, and the next one resumes it", async () => {
  const killed = startInTerminal(project, ["count"], { FAUX_SCRIPT: "slow" });
  await killed.shows("token20 ");
  expect(killed.screen()).not.toContain("token1999");
  await killed.killWithItsHost();

  const { stdout, exitCode } = await project.run("resumed", ["and then?"]);
  expect(exitCode).toBe(0);
  expect(stdout).toBe("resumed answer\nnew answer\n");
}, 60_000);

test("compiled: a second run is refused, and Ctrl+C aborts the first", async () => {
  const first = project.start("hang", ["wait"]);
  await readUntil(first.stderr, "model called");
  expect((await project.run("report", ["me too"])).stderr).toContain("Another run is already working");
  first.kill("SIGINT");
  expect(await first.exited).toBe(130);
}, 30_000);

test("compiled: a sign-in in the terminal stores the key", async () => {
  await Bun.write(join(project.home, "auth.json"), "{}");
  const run = startInTerminal(project, ["providers"]);
  await run.shows("Providers\r\n");
  run.type("alpha");
  run.type("\r");
  await run.shows("Enter Alpha API key");
  run.type("sk-compiled");
  run.type("\r");
  await run.shows("Default model\r\n");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect((await project.read("auth.json")).alpha.key).toBe("sk-compiled");
}, 30_000);

test("compiled: a background run starts its own process from the binary", async () => {
  const started = await project.run("report", ["-b", "go"]);
  expect(started.stderr).toStartWith("Task 1 works in its own copy of the project");
  const answer = async () => (await project.run("report", ["tasks", "read", "1"])).stdout;
  await until(async () => (await answer()) || undefined);
  expect(await answer()).toBe("small has seen 1: go\n");
}, 30_000);

test("compiled: a large image is made smaller by the program itself", async () => {
  const program = join(directory, "images-cli");
  await compileLikeTheRelease(join(import.meta.dir, "..", "support", "images-cli.ts"), program);
  const picture = join(project.folder, "wide.png");
  await Bun.write(picture, png(3024, 1964));
  const child = Bun.spawn([program, picture], { cwd: project.folder, stdout: "pipe", stderr: "inherit" });
  const shrunk = Buffer.from(await new Response(child.stdout).arrayBuffer());
  expect(pngSize(shrunk)).toEqual({ width: 2000, height: 1299 });
}, 60_000);
