const GRACE_MS = 100;

export function signalGroup(leader: number, signal: NodeJS.Signals | 0) {
  try {
    return process.kill(-leader, signal);
  } catch {
    return false;
  }
}

export function endGroups(leaders: readonly number[]) {
  const asked = leaders.filter((leader) => signalGroup(leader, "SIGTERM"));
  const deadline = performance.now() + GRACE_MS;
  while (asked.some((leader) => signalGroup(leader, 0)) && performance.now() < deadline) Bun.sleepSync(5);
  for (const leader of asked) signalGroup(leader, "SIGKILL");
}
