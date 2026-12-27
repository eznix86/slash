import type { Context } from "@earendil-works/chord/context";
import { withAbortSignal, withoutAbortSignal } from "@earendil-works/chord/context";
import type { ExecutionEnv, ShellExecOptions } from "@earendil-works/pi-durable/env";

const KEPT_UNTIL_MOVED = 64 * 1024;

type Sink = (text: string) => void;

export function startProcess(
  env: ExecutionEnv,
  command: Parameters<ExecutionEnv["exec"]>[0],
  options: ShellExecOptions | undefined,
  context: Context,
) {
  const own = new AbortController();
  const caller = context.abortSignal;
  const kill = () => own.abort();
  caller?.addEventListener("abort", kill, { once: true });
  if (caller?.aborted) kill();

  const early: string[] = [];
  let kept = 0;
  let sink: Sink | undefined;
  let hasEnded = false;

  function keep(text: string) {
    early.push(text);
    kept += text.length;
    while (kept - early[0]!.length >= KEPT_UNTIL_MOVED) kept -= early.shift()!.length;
  }

  const result = env
    .exec(
      command,
      {
        ...options,
        onOutput(text, outputContext, info) {
          if (sink) return sink(text);
          keep(text);
          options?.onOutput?.(text, outputContext, info);
        },
      },
      withAbortSignal(own.signal, withoutAbortSignal(context)),
    )
    .finally(() => {
      hasEnded = true;
      caller?.removeEventListener("abort", kill);
    });

  return {
    result,
    kill,
    hasEnded: () => hasEnded,
    handOver(next: Sink) {
      next(early.join(""));
      early.length = 0;
      sink = next;
      caller?.removeEventListener("abort", kill);
    },
  };
}

export type RunningProcess = ReturnType<typeof startProcess>;
