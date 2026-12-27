import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@earendil-works/chord/context";
import type { ShellExecOptions } from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { endedWithUs } from "~/agent/jobs/watched.ts";
import { isAlive, killIfAlive, until } from "~test/support/background.ts";

let directory: string;
let env: NodeExecutionEnv;
beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), "slash-watched-")));
  env = new NodeExecutionEnv({ cwd: directory, shellEnv: { FOO: "bar" } });
});
afterEach(() => rm(directory, { recursive: true, force: true }));

async function ran(command: string | readonly string[], options: ShellExecOptions = {}, signal?: AbortSignal) {
  let output = "";
  const result = await env.exec(
    command,
    { ...options, onOutput: (text) => (output += text) },
    signal ? withAbortSignal(signal, context) : context,
  );
  return { output, ...(result.ok ? { exitCode: result.value.exitCode } : { error: result.error.code }) };
}

test.each([
  "exit 7",
  "kill -TERM $$",
  "kill -KILL $$",
  "kill -INT $$",
  "kill 0",
  "if then",
  'echo "$0 $SHLVL $FOO $-"; pwd',
  "cat; echo after stdin",
  "for i in 1 2 3; do echo out$i; sleep 0.02; echo err$i >&2; sleep 0.02; done",
  "sleep 0.1 & wait; echo waited",
  "trap 'echo leaving' EXIT; set -e; false",
  `echo ${"x".repeat(100_000)} | wc -c`,
  "bash -c 'echo $SHLVL'",
  "echo $PPID",
  "kill -TERM -- -$$",
])("%s runs as it does without the watcher", async (command) => {
  expect(await ran(endedWithUs(command))).toEqual(await ran(command));
});

test("a program given with its arguments runs as it does without the watcher", async () => {
  const command = ["printf", "%s|", "a b", "$HOME"];
  expect(await ran(endedWithUs(command))).toEqual(await ran(command));
});

const group = "ps -o pgid= $$ | tr -d ' ' > group";
const groupFile = () => Bun.file(join(directory, "group"));
const groupIn = () =>
  until(async () => ((await groupFile().exists()) ? Number(await groupFile().text()) || undefined : undefined));
const isEmpty = (pgid: number) => Bun.spawnSync(["pgrep", "-g", String(pgid)]).exitCode !== 0;

test("no watcher stays after the command has ended", async () => {
  await ran(endedWithUs(`${group}; true`));
  const pgid = await groupIn();
  await until(() => isEmpty(pgid) || undefined);
});

test("a process that the command leaves running lives on", async () => {
  await ran(endedWithUs("sleep 30 >/dev/null 2>&1 & echo $! > left"));
  const pid = Number(await Bun.file(join(directory, "left")).text());
  await Bun.sleep(800);
  expect(isAlive(pid)).toBe(true);
  killIfAlive(pid);
});

test.each(["timeout", "abort"] as const)("%s ends the whole group", async (way) => {
  const command = endedWithUs(`${group}; sleep 30 & wait`);
  const stopper = new AbortController();
  const running = ran(command, way === "timeout" ? { timeout: 1 } : {}, stopper.signal);
  if (way === "abort") {
    await groupIn();
    stopper.abort();
  }
  expect(await running).toMatchObject({ error: way === "timeout" ? "timeout" : "aborted" });
  const pgid = await groupIn();
  await until(() => isEmpty(pgid) || undefined);
});
