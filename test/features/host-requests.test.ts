import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tryLockRemovedOnRelease } from "~/support/lock.ts";
import { connectMessages, type Connection } from "~/support/socket-messages.ts";
import { PROTOCOL_VERSION, type Request } from "~/tasks/protocol.ts";
import { openTaskStore } from "~/tasks/store.ts";
import { HOST_FLAG } from "~/tasks/start-host.ts";
import { git } from "~test/jobs/project.ts";
import { isAlive, killIfAlive, until } from "~test/support/background.ts";
import { createProject } from "~test/support/project.ts";

setDefaultTimeout(30_000);
const cli = join(import.meta.dir, "..", "support", "faux-cli.ts");
const jobCli = join(import.meta.dir, "..", "support", "job-cli.ts");

let project: Awaited<ReturnType<typeof createProject>>;
const hosts: number[] = [];
const connections: Connection[] = [];
beforeEach(async () => {
  project = await createProject();
});
afterEach(async () => {
  for (const connection of connections.splice(0)) connection.close();
  for (const pid of hosts.splice(0)) killIfAlive(pid);
  await project.remove();
});

const socket = () => join(project.home, "_tasks", "0000000a.sock");
const gate = () => join(project.root, "copy-now");

async function connect(version = PROTOCOL_VERSION) {
  const connection = await until(() => connectMessages(socket(), version).catch(() => undefined));
  connections.push(connection);
  return connection;
}

async function host(env: Record<string, string> = {}, program = cli) {
  await mkdir(join(project.home, "_tasks"), { recursive: true });
  const child = Bun.spawn([process.execPath, program, HOST_FLAG, socket()], {
    cwd: project.folder,
    env: { ...project.env("report"), ...env },
    stdio: ["ignore", "ignore", "ignore"],
  });
  hosts.push(child.pid);
  return child;
}

const ask = (connection: Connection, request: Request, update?: (body: unknown) => void) =>
  connection.ask(request, update);

function updates(connection: Connection, request: Request) {
  const seen: { kind: string }[] = [];
  const failure: { reason?: string } = {};
  ask(connection, request, (body) => seen.push(body as { kind: string })).catch((error: Error) => {
    failure.reason = error.message;
  });
  return { seen, failure, kinds: () => seen.map(({ kind }) => kind) };
}

async function opened({ asJob = false } = {}) {
  const connection = await connect();
  const claim = updates(connection, {
    kind: "start",
    place: "folder",
    session: { kind: "new" },
    offersWaysOut: false,
    measures: "process",
    person: false,
  });
  await until(() => claim.seen.length > 0 || undefined);
  await ask(connection, { kind: "open", model: { provider: "alpha", modelId: "small" }, announce: false, asJob });
  return connection;
}

const becomeTask: Request = { kind: "background", draft: "" };

async function slowCopies() {
  const bin = join(project.root, "bin");
  await mkdir(bin);
  const wait = `#!/bin/sh\nwhile [ ! -f "${gate()}" ]; do sleep 0.02; done\nexec /bin/cp "$@"\n`;
  await writeFile(join(bin, "cp"), wait);
  await chmod(join(bin, "cp"), 0o755);
  return { PATH: `${bin}:${process.env.PATH}` };
}

async function preparing() {
  git(project.folder, "init", "--quiet");
  await host({ ...(await slowCopies()), FAUX_SCRIPT: "held" });
  const first = await opened({ asJob: true });
  await ask(first, { kind: "background", draft: "", pending: "go" });
  await ask(first, { kind: "detach" });
}

test("a task that could not leave its screen still ends when that screen is gone", async () => {
  const child = await host();
  const connection = await opened();
  await mkdir(join(project.home, "_tasks", "1.lock"));
  await expect(ask(connection, becomeTask)).rejects.toThrow();
  connection.close();
  await child.exited;
});

test("a screen that goes while the run becomes a task leaves no host behind", async () => {
  const child = await host();
  const connection = await opened();
  void ask(connection, becomeTask).catch(() => {});
  connection.close();
  await child.exited;
  expect(openTaskStore({ directory: project.home }).read(1)?.end).toMatchObject({ kind: "finished" });
});

test("opening a job that is still copying says so at once and opens when the copy is there", async () => {
  await preparing();
  const attach = updates(await connect(), { kind: "attach" });
  await until(() => attach.seen.length > 0 || undefined);
  expect(attach.kinds()).toEqual(["preparing"]);
  await writeFile(gate(), "");
  await until(() => attach.kinds().includes("opened") || undefined);
});

test("of two screens that open a job during its copy, one gets it and the other is told", async () => {
  await preparing();
  const both = [updates(await connect(), { kind: "attach" }), updates(await connect(), { kind: "attach" })];
  await until(() => both.every(({ seen }) => seen.length > 0) || undefined);
  await writeFile(gate(), "");
  const taken = () => both.filter((each) => each.kinds().includes("opened")).length;
  const refused = () => both.flatMap(({ failure }) => failure.reason ?? []);
  await until(() => (taken() + refused().length === 2 ? true : undefined));
  expect(taken()).toBe(1);
  expect(refused()).toEqual(["Task 1 is open on another screen"]);
});

async function textOnOpen() {
  const connection = await connect();
  const attach = updates(connection, { kind: "attach" });
  await until(() => attach.seen.length > 0 || attach.failure.reason || undefined);
  const [first] = attach.seen as { kind: string; text?: string }[];
  if (first?.kind === "opened") await ask(connection, { kind: "detach" });
  connection.close();
  return first?.text;
}

test("opening a job while it delivers says that it is delivering", async () => {
  git(project.folder, "init", "--quiet");
  await mkdir(join(project.home, "_copies"), { recursive: true });
  using _held = tryLockRemovedOnRelease(join(project.home, "_copies", `project-${Bun.hash(project.folder)}.lock`))!;
  await host({ JOB_RUNS: "echo b > made.txt" }, jobCli);
  const first = await opened({ asJob: true });
  await ask(first, { kind: "background", draft: "", pending: "go" });
  await ask(first, { kind: "detach" });
  const said = await until(async () => {
    const text = await textOnOpen();
    return text?.includes("delivering") ? text : undefined;
  });
  expect(said).toBe("Task 1 is delivering its changes");
});

test.each([14, 13, 12])("a program of version %i can see and stop a task, and cannot open it", async (version) => {
  await preparing();
  const older = await connect(version);
  expect(await ask(older, { kind: "ping" })).toMatchObject({ state: expect.any(String) });
  await expect(ask(older, { kind: "attach" })).rejects.toThrow(`protocol version 15, not ${version}`);
  await ask(older, { kind: "stop" });
  const [pid] = hosts;
  await until(() => !isAlive(pid!) || undefined);
  expect(existsSync(socket())).toBe(false);
  expect(readFileSync(join(project.home, "_tasks", "1.json"), "utf8")).toContain('"stopped"');
});
