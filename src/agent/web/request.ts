import type { Network } from "~/agent/web/network.ts";
import type { Clock } from "~/support/clock.ts";
import { messageOf } from "~/support/message-of.ts";
import { unlessAborted } from "~/support/unless-aborted.ts";

const TIME_LIMIT_MS = 30_000;
const LARGEST_BYTES = 5 * 1024 * 1024;

export type Web = { network: Network; clock: Clock; refusal?: (host: string) => Promise<string | undefined> };

export function timeLimit(clock: Clock, stop?: AbortSignal, milliseconds = TIME_LIMIT_MS) {
  const late = new AbortController();
  const tooLong = `The request took more than ${milliseconds / 1000} seconds`;
  const timer = clock.after(milliseconds, () => late.abort(new Error(tooLong)));
  return {
    signal: stop ? AbortSignal.any([stop, late.signal]) : late.signal,
    [Symbol.dispose]: () => timer[Symbol.dispose](),
  };
}

export function unreachable(host: string, signal: AbortSignal) {
  return (error: unknown): never => {
    signal.throwIfAborted();
    const reason = messageOf(error);
    throw new Error(`Could not reach ${host}: ${reason}`, { cause: error });
  };
}

export async function bodyOf(response: Response, host: string, signal: AbortSignal) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  while (reader) {
    const { done, value } = await unlessAborted(reader.read(), signal).catch(unreachable(host, signal));
    if (done) break;
    size += value.byteLength;
    if (size > LARGEST_BYTES) {
      await reader.cancel();
      throw new Error("The answer is over 5 MB, which is too large to read");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
