export type Stopped = { blocked: number; notRun?: number };

export function blockedLine({ blocked, notRun = 0 }: Stopped, command: string) {
  if (notRun === 0) return `${blocked} blocked by the sandbox · ${command}`;
  return `${blocked} ${notRun < blocked ? "blocked" : "not run"} · ${command}`;
}
