import { type ExecutionEnv, ExecutionError } from "@earendil-works/pi-durable/env";
import type { Sandbox } from "~/sandbox/sandbox.ts";
import type { Caller } from "~/sandbox/types.ts";

type Exec = Parameters<ExecutionEnv["exec"]>;

type Ran = Awaited<ReturnType<ExecutionEnv["exec"]>>;

type Argv = (line: string) => string | readonly string[];

function timedOut(ran: Ran, timeout: number | undefined): Ran {
  const { spillPath } = ran.ok ? ran.value : ran.error;
  const error = new ExecutionError("timeout", `timeout:${timeout}`);
  return { ok: false, error: Object.assign(error, spillPath === undefined ? {} : { spillPath }) };
}

export function sandboxedEnv(
  sandbox: Sandbox | undefined,
  env: ExecutionEnv,
  caller: Caller,
  argv: Argv = (line) => line,
) {
  const open = (...[command, ...rest]: Exec) =>
    env.exec(typeof command === "string" ? argv(command) : command, ...rest);
  async function confined(sandbox: Sandbox, ...run: Exec) {
    const [command, options, context] = run;
    if (typeof command !== "string" || !(await sandbox.isActive())) return open(...run);
    const { timeout, ...untimed } = options ?? {};
    try {
      return await sandbox.run({
        line: command,
        cwd: options?.cwd ?? env.cwd,
        timeout,
        caller,
        context,
        execute: (line, watch, during) =>
          env.exec(
            argv(line),
            {
              ...untimed,
              onOutput(text, ...rest) {
                watch(text);
                options?.onOutput?.(text, ...rest);
              },
            },
            during,
          ),
        hasFailed: (result) => result.ok && result.value.exitCode !== 0,
        timedOut: (ran): Ran => timedOut(ran, timeout),
        note: (text) => options?.onOutput?.(text, context, { stream: "stderr" }),
        refused: (why): Ran => ({ ok: false, error: new ExecutionError("unknown", why) }),
      });
    } catch (error) {
      if (!context.abortSignal?.aborted) throw error;
      return { ok: false as const, error: new ExecutionError("aborted", "aborted") };
    }
  }
  const exec = sandbox ? (...run: Exec) => confined(sandbox, ...run) : open;
  return Object.create(env, { exec: { value: exec } }) as ExecutionEnv;
}
