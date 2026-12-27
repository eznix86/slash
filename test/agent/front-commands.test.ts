import { expect, test } from "bun:test";
import { BACKGROUND_CONTEXT as context, type Context } from "@earendil-works/chord/context";
import type { TaskId, ToolExecutionApi } from "@earendil-works/pi-durable";
import { type ExecutionEnv, ExecutionError, type ShellExecOptions } from "@earendil-works/pi-durable/env";
import { frontCalls } from "~/agent/jobs/front-calls.ts";
import { frontCommands } from "~/agent/jobs/front-commands.ts";
import type { JobLogs } from "~/agent/jobs/logs.ts";
import { frontSubagents } from "~/agent/subagents/front.ts";

function running({ append }: { append?: () => never } = {}) {
  let log = "";
  let ownOutput = "";
  let options: ShellExecOptions | undefined;
  let signal: AbortSignal | undefined;
  const exit = Promise.withResolvers<Awaited<ReturnType<ExecutionEnv["exec"]>>>();
  const env = {
    exec(_command: string, given: ShellExecOptions, called: Context) {
      options = given;
      signal = called.abortSignal;
      return exit.promise;
    },
  } as unknown as ExecutionEnv;
  const logs = { append: append ?? ((_job: number, text: string) => (log += text)) } as unknown as JobLogs;
  const api = {
    env,
    taskId: 3,
    now: () => 7,
    retainedOutput: () => ({ text: ownOutput, truncated: false }),
  } as unknown as ToolExecutionApi;
  const calls = frontCalls();
  const front = frontCommands({ logs, working: async () => () => {}, calls });
  return {
    calls,
    isStarted: () => signal !== undefined,
    front,
    api,
    log: () => log,
    isKilled: () => signal!.aborted,
    print: (text: string) => options!.onOutput!(text, context, { stream: "stdout" }),
    own: (text: string) => void (ownOutput += text),
    end: () => exit.resolve({ ok: true, value: { exitCode: 0 } }),
    die: (message: string) => exit.resolve({ ok: false, error: new ExecutionError("aborted", message) }),
    obeyed: async (watched: ToolExecutionApi) => {
      const ran = await watched.env!.exec("x", {}, context);
      if (!ran.ok) throw new Error("Command aborted");
      return { output: [] };
    },
    execute: async (watched: ToolExecutionApi) => {
      await watched.env!.exec("x", { onOutput: (text) => (ownOutput += text) }, context);
      return { output: [{ type: "text" as const, text: "ended in front" }] };
    },
  };
}

test("a command that ends before the move is answered gives its own result and no job", async () => {
  const made = running();
  let isAdopted = false;
  const call = made.front.run({
    command: { command: "x" },
    api: made.api,
    context,
    execute: made.execute,
    adopt: async () => ((isAdopted = true), 1),
  });
  made.end();
  const moved = made.front.moveAll(1);
  expect(await call).toMatchObject({ output: [{ text: "ended in front" }] });
  await moved;
  expect(isAdopted).toBe(false);
});

test("a command that ends while its job is made gives the job the result and all the output", async () => {
  const made = running();
  const call = made.front.run({
    command: { command: "x" },
    api: made.api,
    context,
    execute: made.execute,
    async adopt({ startedAt }, hold) {
      expect(startedAt).toBe(7);
      hold(1);
      made.print("during\n");
      made.end();
      await Bun.sleep(5);
      return 1;
    },
  });
  made.print("before\n");
  expect(await made.front.moveAll(1)).toBe("sent");
  const result = await call;

  expect(JSON.stringify(result)).toContain("as command 1");
  expect(JSON.stringify(result)).not.toContain("ended in front");
  expect(await made.front.resultOf(1, context)).toMatchObject({ ok: true });
  expect(await made.front.resultOf(1, context)).toBeUndefined();
  expect(made.log()).toBe("before\nduring\n");
});

test.each([
  ["the job cannot be made", {}, true],
  [
    "the job log cannot be written",
    {
      append: () => {
        throw new Error("disk full");
      },
    },
    false,
  ],
] as const)("when %s the command is killed and nothing is left waiting", async (_what, faults, isRefused) => {
  const made = running(faults);
  const call = made.front.run({
    command: { command: "x" },
    api: made.api,
    context,
    execute: made.execute,
    async adopt(_command, hold) {
      hold(1);
      if (isRefused) throw new Error("disk full");
      return 1;
    },
  });
  const moved = made.front.moveAll(1);

  await expect(call).rejects.toThrow("disk full");
  await moved;
  expect(made.isKilled()).toBe(true);
  made.end();
  if (!isRefused) expect(await made.front.resultOf(1, context)).toMatchObject({ ok: true });
});

test("a move says that the message waits while the step has more calls than what moved", async () => {
  const made = running();
  const call = made.front.run({
    command: { command: "x" },
    api: made.api,
    context,
    execute: made.execute,
    adopt: async (_command, hold) => (hold(1), 1),
  });
  expect(await made.front.moveAll(2)).toBe("waits");
  await call;
  made.end();
});

const TASK = 3 as TaskId;

test("a stop that a machine does not confirm is told beside the stop", async () => {
  const made = running();
  const call = made.front.run({
    command: { command: "x", machine: "web1" },
    api: made.api,
    context,
    execute: made.obeyed,
    adopt: async () => 1,
  });
  expect(made.front.stopCall(TASK)).toBe(true);
  made.die("web1 did not confirm the stop: the command may still run there.");

  const told = JSON.stringify(await call);
  expect(told).toContain("The user stopped this command on web1.");
  expect(told).toContain("may still run there");
});

test("a command that was stopped and is still dying is not moved to the background", async () => {
  const made = running();
  let isAdopted = false;
  const call = made.front.run({
    command: { command: "x" },
    api: made.api,
    context,
    execute: made.obeyed,
    adopt: async () => ((isAdopted = true), 1),
  });
  made.front.stopCall(TASK);
  const moved = made.front.moveAll(1);
  await Bun.sleep(5);
  made.die("aborted");

  expect(JSON.stringify(await call)).toContain("The user stopped this command.");
  await moved;
  expect(isAdopted).toBe(false);
});

test("a command that moves to the background is not stopped", async () => {
  const made = running();
  let stopping: boolean | undefined;
  const call = made.front.run({
    command: { command: "x" },
    api: made.api,
    context,
    execute: made.execute,
    async adopt(_command, hold) {
      hold(1);
      stopping = made.front.stopCall(TASK);
      return 1;
    },
  });
  await made.front.moveAll(1);
  await call;

  expect(stopping).toBe(false);
  expect(made.isKilled()).toBe(false);
  made.end();
});

test("a command or a subagent that was cancelled before it started does not start", async () => {
  const made = running();
  expect(made.calls.cancel(TASK)).toBe(true);
  const told = await made.front.run({
    command: { command: "x" },
    api: made.api,
    context,
    execute: made.obeyed,
    adopt: async () => 1,
  });
  using subagent = frontSubagents(made.calls).enter(TASK);

  expect(made.isStarted()).toBe(false);
  expect(JSON.stringify(told)).toContain("The user stopped this command.");
  expect(subagent.signal.aborted).toBe(true);
});
