import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { connectMessages } from "~/support/socket-messages.ts";
import { PROTOCOL_VERSION } from "~/tasks/protocol.ts";
import { allEnd, appears, commandPid, faultyCli, start } from "~test/support/hosted.ts";
import { ended, hostPids, hostsOver, type Project, store, useProjects } from "~test/support/open-task.ts";

setDefaultTimeout(20_000);
const newProject = useProjects();

const faulty = (project: Project) => ({ ...project, command: [process.execPath, faultyCli] });

test.each([
  ["a prompt", ["go"]],
  ["a background run", ["-b", "go"]],
])("%s whose client goes before the run begins is never sent", async (_name, args) => {
  const project = await newProject();
  const run = start(faulty(project), "report", args, { FAULT: "open" });
  await appears(project, "held-open");
  run.child.kill("SIGKILL");
  await run.child.exited;
  await hostsOver(project);
  expect(existsSync(join(project.folder, "called"))).toBe(false);
  expect((await project.run("report", ["tasks"])).stdout).toBe("No tasks\n");
  expect((await project.run("report", ["next"])).stdout).toBe("small has seen 1: next\n");
});

test("a task that is ending refuses a screen and a message", async () => {
  const project = await newProject();
  const run = start(faulty(project), "report", ["-b", "go"], { FAULT: "dispose" });
  expect(await run.child.exited).toBe(0);
  await appears(project, "held-dispose");
  const { socket } = store(project).read(1)!;
  const connection = await connectMessages(store(project).socketPath(socket), PROTOCOL_VERSION);
  const submit = { kind: "call", call: { name: "submit", args: [{ text: "late", delivery: "prompt" }] } };
  for (const request of [{ kind: "attach" }, submit, { kind: "watch", watch: 1 }]) {
    await expect(connection.ask(request)).rejects.toThrow("Task 1 has ended");
  }
  connection.close();
  await Bun.write(join(project.folder, "free-dispose"), "");
  expect(await ended(project)).toMatchObject({ kind: "finished" });
  await hostsOver(project);
});

test("the end is written when the figures cannot be read", async () => {
  const project = await newProject();
  const run = start(faulty(project), "report", ["-b", "go"], { FAULT: "figures" });
  expect(await run.child.exited).toBe(0);
  expect(await ended(project)).toMatchObject({ kind: "finished" });
  await hostsOver(project);
});

test("a run that does not stop is ended with its commands", async () => {
  const project = await newProject();
  const run = start(faulty(project), "survivor", ["-b", "go"], { FAULT: "abort" });
  expect(await run.child.exited).toBe(0);
  const command = await commandPid(project);
  process.kill(hostPids(project)[0]!, "SIGTERM");
  expect(await ended(project)).toMatchObject({ kind: "stopped" });
  await allEnd(command, ...hostPids(project));
});
