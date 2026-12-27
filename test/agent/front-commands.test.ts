import { expect, test } from "bun:test";
import { BACKGROUND_CONTEXT as context, type Context } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import type { ExecutionEnv, ShellExecOptions } from "@earendil-works/pi-durable/env";
import { frontCommands } from "~/agent/jobs/front-commands.ts";
import type { JobLogs } from "~/agent/jobs/logs.ts";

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
    now: () => 7,
    retainedOutput: () => ({ text: ownOutput, truncated: false }),
  } as unknown as ToolExecutionApi;
  const front = frontCommands({ logs, working: async () => () => {} });
  return {
    front,
    api,
    log: () => log,
    isKilled: () => signal!.aborted,
    print: (text: string) => options!.onOutput!(text, context, { stream: "stdout" }),
    own: (text: string) => void (ownOutput += text),
    end: () => exit.resolve({ ok: true, value: { exitCode: 0 } }),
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
