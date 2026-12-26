const CONVERSION_MS = 800;

export type Page = { html: string; address: string };

export async function convertedText(html: string, address: URL, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./readable-worker.ts", import.meta.url));
  worker.unref();
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const tooComplex = () => reject(new Error("The page is too complex to convert to text"));
  const stopped = () => reject(signal.reason);
  const timer = setTimeout(tooComplex, CONVERSION_MS);
  signal.addEventListener("abort", stopped, { once: true });
  worker.onmessage = ({ data }) => resolve(data as string);
  worker.onerror = (event) => reject(new Error(event.message));
  worker.postMessage({ html, address: address.href } satisfies Page);
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stopped);
    worker.terminate();
  }
}
