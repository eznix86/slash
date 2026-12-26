const WORKER = `
let pattern;
onmessage = ({ data }) => {
  if (data.pattern !== undefined) return void (pattern = new RegExp(data.pattern));
  const found = [];
  const lines = data.text.split("\\n");
  for (let index = 0; index < lines.length && found.length <= data.most; index++) {
    if (pattern.test(lines[index].slice(0, data.searched))) found.push(index);
  }
  postMessage(found);
};
`;

export type Limits = { milliseconds: number; signal?: AbortSignal };

export type Wanted = { most: number; searched: number };

export function createLineMatcher(pattern: string, { milliseconds, signal }: Limits) {
  new RegExp(pattern);
  const url = URL.createObjectURL(new Blob([WORKER], { type: "text/javascript" }));
  const worker = new Worker(url);
  worker.postMessage({ pattern });
  let spent = 0;

  async function matching(text: string, { most, searched }: Wanted) {
    signal?.throwIfAborted();
    const { promise, resolve, reject } = Promise.withResolvers<number[]>();
    const tooSlow = () =>
      reject(new Error(`The search took more than ${milliseconds / 1000}s. Use a simpler pattern or search less.`));
    const stopped = () => reject(signal!.reason);
    const timer = setTimeout(tooSlow, Math.max(0, milliseconds - spent));
    const since = performance.now();
    signal?.addEventListener("abort", stopped, { once: true });
    worker.onmessage = ({ data }) => resolve(data as number[]);
    worker.onerror = (event) => reject(new Error(event.message));
    worker.postMessage({ text, most, searched });
    try {
      return await promise;
    } finally {
      spent += performance.now() - since;
      clearTimeout(timer);
      signal?.removeEventListener("abort", stopped);
    }
  }

  return {
    matching,
    [Symbol.dispose]() {
      worker.terminate();
      URL.revokeObjectURL(url);
    },
  };
}
