const SIGNALS = ["SIGINT", "SIGTERM", "SIGQUIT", "SIGHUP"] as const;
const pending = new Set<() => void>();

export function restoreOnExit(restore: () => void): Disposable {
  if (pending.size === 0) listen();
  pending.add(restore);
  return {
    [Symbol.dispose]() {
      if (!pending.delete(restore)) return;
      restore();
      if (pending.size === 0) stopListening();
    },
  };
}

function restoreAll() {
  const restores = [...pending].reverse();
  pending.clear();
  for (const restore of restores) {
    try {
      restore();
    } catch {
      continue;
    }
  }
  stopListening();
}

function dieRestored(signal: NodeJS.Signals) {
  if (process.listenerCount(signal) > 1) return;
  restoreAll();
  process.kill(process.pid, signal);
}

function listen() {
  process.on("exit", restoreAll);
  for (const signal of SIGNALS) process.prependListener(signal, dieRestored);
}

function stopListening() {
  process.removeListener("exit", restoreAll);
  for (const signal of SIGNALS) process.removeListener(signal, dieRestored);
}
