const TICK_MS = 50;

export function countdown(seconds: number | undefined, isPaused: () => boolean) {
  const expired = new AbortController();
  let left = (seconds ?? 0) * 1000;
  let at = performance.now();
  const ticking =
    seconds === undefined
      ? undefined
      : setInterval(() => {
          const now = performance.now();
          if (!isPaused()) left -= now - at;
          at = now;
          if (left <= 0) expired.abort();
        }, TICK_MS);
  return {
    signal: expired.signal,
    [Symbol.dispose]: () => clearInterval(ticking),
  };
}
