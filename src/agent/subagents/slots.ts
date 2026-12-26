import type { Context } from "@earendil-works/chord/context";

type Waiting<Holder> = { holder: Holder; enter: () => void };

export function createSlots<Holder>(most: number, recorded: (context: Context) => Promise<Holder[]>) {
  let restored: Promise<Set<Holder>> | undefined;
  const queue: Waiting<Holder>[] = [];

  function release(held: Set<Holder>, holder: Holder) {
    held.delete(holder);
    const next = held.size < most ? queue.shift() : undefined;
    if (!next) return;
    held.add(next.holder);
    next.enter();
  }

  async function turn(holder: Holder, signal: AbortSignal | undefined) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const waiting = { holder, enter: resolve };
    function leave() {
      const at = queue.indexOf(waiting);
      if (at < 0) return;
      queue.splice(at, 1);
      reject(signal?.reason);
    }
    queue.push(waiting);
    signal?.addEventListener("abort", leave, { once: true });
    await promise.finally(() => signal?.removeEventListener("abort", leave));
  }

  async function restore(context: Context): Promise<Set<Holder>> {
    const isFirst = restored === undefined;
    const attempt = (restored ??= recorded(context).then((holders) => new Set(holders)));
    try {
      return await attempt;
    } catch (error) {
      if (restored === attempt) restored = undefined;
      if (isFirst) throw error;
      return restore(context);
    }
  }

  return async (holder: Holder, context: Context, waits: () => Promise<void>): Promise<Disposable> => {
    const held = await restore(context);
    const signal = context.abortSignal;
    if (!held.has(holder) && held.size >= most) await waits();
    signal?.throwIfAborted();
    if (held.has(holder) || held.size < most) held.add(holder);
    else await turn(holder, signal);
    return { [Symbol.dispose]: () => release(held, holder) };
  };
}
