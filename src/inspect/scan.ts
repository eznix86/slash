import type { Posted, Scanned, ScanRequest } from "~/inspect/scan-worker.ts";
import { Refusal } from "~/inspect/types.ts";

export const SCANNED_WITHIN_MS = 30_000;

type Limits = { signal: AbortSignal; withinMs?: number };

export async function scanned<Request extends ScanRequest>(
  request: Request,
  { signal, withinMs = SCANNED_WITHIN_MS }: Limits,
): Promise<Scanned<Request["kind"]>> {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./scan-worker.ts", import.meta.url));
  const { promise, resolve, reject } = Promise.withResolvers<Scanned<Request["kind"]>>();
  const stopped = () => reject(signal.reason);
  const timer = setTimeout(() => reject(new Refusal("it took too long to scan")), withinMs);
  signal.addEventListener("abort", stopped, { once: true });
  worker.onmessage = ({ data }) => {
    const posted = data as Posted<Request["kind"]>;
    if ("refused" in posted) reject(new Refusal(posted.refused));
    else resolve(posted.done);
  };
  worker.onerror = (event) => reject(new Error(event.message));
  worker.postMessage(request);
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stopped);
    worker.terminate();
  }
}
