export function createChanges() {
  const listeners = new Set<() => void>();
  let isClosed = false;

  function changed() {
    for (const listener of listeners) listener();
    listeners.clear();
  }

  const next = () => new Promise<void>((resolve) => listeners.add(resolve));

  return {
    changed,
    next,
    close() {
      isClosed = true;
      changed();
    },
    async after<T>(seen: string | undefined, read: () => Promise<T>, beforeClosedError?: () => Promise<unknown>) {
      for (;;) {
        const change = next();
        if (isClosed) {
          await beforeClosedError?.();
          throw new Error("The conversation is closed");
        }
        const now = await read();
        if (seen === undefined || JSON.stringify(now) !== seen) return now;
        await change;
      }
    },
  };
}

type Taken = "stop" | void;

export async function eachChange<T>(
  read: (...after: [] | [string]) => Promise<T>,
  take: (now: T) => Taken | Promise<Taken>,
  first?: T,
) {
  let now = first ?? (await read());
  for (;;) {
    const after = JSON.stringify(now);
    if ((await take(now)) === "stop") return;
    now = await read(after);
  }
}
