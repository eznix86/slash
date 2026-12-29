import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { shown } from "~test/support/open-task.ts";
import { createProject } from "~test/support/project.ts";
import { startSshd } from "~test/support/sshd.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

const cli = join(import.meta.dir, "../support/machines-cli.ts");

let sshd: Awaited<ReturnType<typeof startSshd>>;
let project: Awaited<ReturnType<typeof createProject>>;
const before = process.env.SLASH_SSH_CONFIG;

beforeAll(async () => {
  sshd = await startSshd();
  process.env.SLASH_SSH_CONFIG = sshd.config;
});
afterAll(async () => {
  restoreEnv("SLASH_SSH_CONFIG", before);
  await sshd.stop();
});
beforeEach(async () => {
  project = await createProject({ command: [process.execPath, cli] });
  await project.save({ asksBeforeRisky: false });
  const machines = [{ host: "alpha", name: "web1", folder: project.root }];
  await writeFile(join(project.home, "machines.json"), JSON.stringify({ machines }));
});
afterEach(() => project.remove());

type Calls = [string, object][][];

const start = (calls: Calls, args = ["go"]) => startInTerminal(project, args, { FAUX_CALLS: JSON.stringify(calls) });
const results = async () => JSON.parse(await readFile(join(project.folder, "results.json"), "utf8")) as string[];
const saved = async () => (await project.read("machines.json")).machines;

test("after a yes the prompt says on which machine the chat is, and the row names it", async () => {
  const chat = start([[["change_machine", { machine: "web1" }]], [["bash", { command: "pwd" }]]], ["-i"]);
  await shown(chat, /Ask anything/);
  chat.type("switch\r");
  await shown(chat, /Work on this machine\?[\s\S]*Now on +this computer[\s\S]*› Switch to it[\s\S]*enter choose/);
  chat.type("\r");
  await shown(chat, /Ran on web1 · pwd[\s\S]*on web1[\s\S]*› Ask anything/);
  expect(chat.display()).toContain("Switched to web1");
  expect((await results())[1]).toBe(`${project.root}\n`);
  chat.child.kill("SIGKILL");
});

test("the edit form shows what changes, and a yes saves it", async () => {
  const run = start([[["edit_machine", { machine: "web1", name: "web2" }]]]);
  await shown(run, /Change this machine\?[\s\S]*enter choose/);
  expect(run.display()).toContain(["⚠ Change this machine?", "  Host    alpha", "  Name    web1 -> web2"].join("\n"));
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("Changed the machine web2 · alpha");
  expect(await saved()).toEqual([{ host: "alpha", name: "web2", folder: project.root }]);
});

test("the removal form shows the machine, and a no keeps it", async () => {
  const run = start([[["remove_machine", { machine: "web1" }]]]);
  await shown(run, /Remove this machine\?[\s\S]*Host +alpha[\s\S]*› Remove it[\s\S]*enter choose/);
  run.type("\u001b[B\r");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("Didn't remove web1");
  expect(await saved()).toHaveLength(1);
});
