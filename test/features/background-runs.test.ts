import { rm } from "node:fs/promises";
import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { finished } from "~test/support/project.ts";
import { isAlive, until, useBackground } from "~test/support/background.ts";

setDefaultTimeout(20_000);
const { project, store, hostPids, release, start, tasks, asked, ended, commandPids } = useBackground();
const directory = () => join(project().home, "_tasks");
const hostOver = () => until(() => (hostPids().some(isAlive) ? undefined : true));

test.each([["-b"], ["--background"], ["b"]])("%s starts a run, says so, and its answer is read later", async (word) => {
  const started = await project().run("report", [word, "fix", "it"]);
  expect(started).toEqual({
    exitCode: 0,
    stdout: "",
    stderr: `Task 1 works in its own copy of the project: fix it · / tasks to look\n/ in ${project().folder} · alpha/small · new session\n`,
  });
  expect(await ended(1)).toMatchObject({ kind: "finished", figures: { cost: expect.any(Number) } });
  await hostOver();
  expect(await tasks("read", "1")).toEqual({
    exitCode: 0,
    stdout: "small has seen 1: fix it\n",
    stderr: "› fix it\n",
  });
  const listed = (await tasks()).stdout;
  expect(listed).toMatch(new RegExp(`^1\tfinished\t\\d{4}-.+Z\t${project().folder}\tfix it\n$`));
});

test("a run that waits is listed as running, and two starts at once get two numbers", async () => {
  const both = await Promise.all([start("held", "one"), start("held", "two")]);
  expect(both.map((one) => one.stderr.split(" works")[0]).sort()).toEqual(["Task 1", "Task 2"]);
  const listed = (await tasks()).stdout;
  expect(listed.split("\n").map((line) => line.split("\t").slice(0, 2))).toEqual([
    ["2", "running"],
    ["1", "running"],
    [""],
  ]);
  expect((await tasks("read", "1")).stderr).toContain("Task 1 is still running");
  await release();
  await Promise.all([ended(1), ended(2)]);
});

test("only the user can open the records and the socket, and ps does not show the prompt", async () => {
  await start("held", "zanzibar", "words");
  const { socket } = store().read(1)!;
  expect(statSync(directory()).mode & 0o777).toBe(0o700);
  expect(statSync(join(directory(), "1.json")).mode & 0o777).toBe(0o600);
  expect(statSync(join(directory(), socket)).mode & 0o777).toBe(0o600);
  const shown = Bun.spawnSync(["ps", "-ww", "-o", "command=", "-p", String(hostPids()[0])]).stdout.toString();
  expect(shown).toContain("--background-host");
  expect(shown).not.toContain("zanzibar");
  await release();
  await ended(1);
  await hostOver();
  expect(existsSync(join(directory(), socket))).toBe(false);
});

test("piped text and the global conversation work, with --model", async () => {
  const env = project().env("report");
  const child = Bun.spawn([...project().command, "g", "b", "--model", "alpha/big", "explain"], {
    cwd: project().folder,
    env,
    stdin: new Blob(["piped"]),
    stdout: "pipe",
    stderr: "pipe",
  });
  expect((await finished(child)).stderr).toContain(`/ global in ${project().folder} · alpha/big`);
  await ended(1);
  expect((await tasks("read", "1")).stdout).toBe("big has seen 1: explain\n\npiped\n");
});

test("a background run leaves the current session alone", async () => {
  await project().run("report", ["mine"]);
  await start("report", "theirs");
  await ended(1);
  expect((await project().run("report", ["again"])).stdout).toBe("small has seen 2: again\n");
  expect((await project().run("report", ["sessions"])).stdout).toContain("\ttheirs\t");
});

test("the session of a running task cannot be deleted, and can once it has ended", async () => {
  await start("held", "busy one");
  const id = basename(store().read(1)!.session);
  expect((await project().run("report", ["sessions", "delete", id])).exitCode).toBe(1);
  await release();
  await ended(1);
  await hostOver();
  expect((await project().run("report", ["sessions", "delete", id])).exitCode).toBe(0);
  expect((await tasks()).stdout).toBe("No tasks\n");
});

test("commands get the same environment as in a normal run", async () => {
  const seen = async () => {
    const lines = (await Bun.file(join(project().folder, "env.txt")).text()).split("\n");
    return lines.filter((line) => !/^(_|SHLVL|PWD|OLDPWD)=/.test(line));
  };
  await project().run("environment", ["go"]);
  const normal = await seen();
  await rm(join(project().folder, "env.txt"));
  await start("environment");
  await ended(1);
  expect(await seen()).toEqual(normal);
});

test("a run that fails later keeps its reason", async () => {
  expect((await start("fail")).exitCode).toBe(0);
  expect(await ended(1)).toMatchObject({ kind: "failed", reason: expect.stringContaining("the model is gone") });
  expect((await tasks("read", "1")).stderr).toContain("Task 1 failed: Run failed");
});

test("a start that fails says why, exits 1 and leaves no task", async () => {
  await Bun.write(join(project().home, "settings.json"), '{"model":{"provider":"alpha","modelId":"nope"}}');
  const failed = await start("report");
  expect(failed.exitCode).toBe(1);
  expect(failed.stderr).toStartWith("/: Unknown model: alpha/nope");
  expect((await tasks()).stdout).toBe("No tasks\n");
  await hostOver();
});

test.each([
  [["-b"], "-b needs a prompt"],
  [["-b", "-i", "go"], "-b cannot be used with a chat"],
  [["b", "c", "go"], "-b cannot be used with a chat"],
  [["-b", "--session", "abc", "go"], "-b cannot be used with --session"],
  [["-b", "--model", "alpha/none", "go"], "Unknown model: alpha/none"],
  [["tasks", "read", "7"], "Unknown task: 7. See / tasks."],
  [["tasks", "stop", "7"], "Unknown task: 7. See / tasks."],
])("%p is refused and starts nothing", async (args, reason) => {
  const refused = await project().run("report", args);
  expect(refused.exitCode).toBe(1);
  expect(refused.stderr).toContain(`/: ${reason}`);
  expect(hostPids()).toEqual([]);
});

test("b alone lists the tasks, and other text after tasks is a prompt", async () => {
  expect((await project().run("report", ["b"])).stdout).toBe("No tasks\n");
  expect((await project().run("report", ["task"])).stdout).toBe("No tasks\n");
  expect((await tasks("are", "slow")).stdout).toBe("small has seen 1: tasks are slow\n");
});

test("stop ends the run and its commands, and waits until it has ended", async () => {
  await start("stubborn");
  const commands = await commandPids();
  expect(await tasks("stop", "1")).toMatchObject({ exitCode: 0, stderr: "Task 1 stopped\n" });
  expect(store().read(1)?.end).toMatchObject({ kind: "stopped" });
  await until(() => (commands.some(isAlive) ? undefined : true), 2000);
  expect((await tasks("stop", "1")).stderr).toBe("Task 1 is not running: stopped\n");
});

test("SIGTERM ends the commands and leaves a stopped record", async () => {
  await start("sleeping");
  const commands = await commandPids();
  process.kill(hostPids()[0]!, "SIGTERM");
  expect(await ended(1)).toMatchObject({ kind: "stopped" });
  await until(() => (commands.some(isAlive) ? undefined : true), 2000);
  await hostOver();
});

test("a host that was killed leaves an interrupted task", async () => {
  await start("held", "doomed");
  await asked();
  process.kill(hostPids()[0]!, "SIGKILL");
  await hostOver();
  expect((await tasks()).stdout).toStartWith("1\tinterrupted\t");
  expect((await tasks("read", "1")).stderr).toMatch(
    /^› doomed\nthe copy is in .+\/_copies\/[0-9a-f]{8}\nTask 1 was interrupted before it ended\n$/,
  );
});

test("a host that is stuck does not respond, and stop says so", async () => {
  await start("held");
  await asked();
  const pid = hostPids()[0]!;
  process.kill(pid, "SIGSTOP");
  try {
    expect((await tasks()).stdout).toStartWith("1\tnot responding\t");
    expect((await tasks("stop", "1")).stderr).toBe("/: Task 1 does not respond. Try / tasks stop 1 again.\n");
  } finally {
    process.kill(pid, "SIGCONT");
  }
  await release();
  await ended(1);
});

test("the run goes on when the terminal that started it closes", async () => {
  let screen = "";
  const line = [...project().command, "-b", "go"].map((word) => `"${word}"`).join(" ");
  const shell = Bun.spawn(["sh", "-c", `${line}; sleep 60`], {
    cwd: project().folder,
    env: project().env("held"),
    terminal: { cols: 120, rows: 40, data: (_terminal, chunk) => void (screen += chunk.toString()) },
  });
  await until(() => (screen.includes("new session") ? true : undefined));
  shell.terminal!.close();
  await shell.exited;
  await asked();
  expect((await tasks()).stdout).toStartWith("1\trunning\t");
  await release();
  expect(await ended(1)).toMatchObject({ kind: "finished" });
});
