const SIGNALS = ["SIGINT", "SIGTERM", "SIGQUIT", "SIGHUP"] as const;
const CLOSED_TERMINAL = "SIGHUP";
const pending = new Set<() => void>();
const lastWords = new Set<() => void>();

export function restoreOnExit(restore: () => void): Disposable {
  listenWhileNeeded();
  pending.add(restore);
  return {
    [Symbol.dispose]() {
      if (!pending.delete(restore)) return;
      restore();
      stopListeningWhenDone();
    },
  };
}

export function sayBeforeKilled(say: () => void): Disposable {
  listenWhileNeeded();
  lastWords.add(say);
  return {
    [Symbol.dispose]() {
      if (lastWords.delete(say)) stopListeningWhenDone();
    },
  };
}

const isNeeded = () => pending.size + lastWords.size > 0;

function listenWhileNeeded() {
  if (!isNeeded()) listen();
}

function stopListeningWhenDone() {
  if (!isNeeded()) stopListening();
}

function restoreAll() {
  const restores = [...pending].reverse();
  pending.clear();
  attempt(restores);
  stopListeningWhenDone();
}

function attempt(actions: Iterable<() => void>) {
  for (const action of actions) {
    try {
      action();
    } catch {
      continue;
    }
  }
}

function dieRestored(signal: NodeJS.Signals) {
  if (process.listenerCount(signal) > 1) return;
  if (signal !== CLOSED_TERMINAL) attempt(lastWords);
  lastWords.clear();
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
