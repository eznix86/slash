import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { Alert, Notifier } from "~/support/alert.ts";

export const notifierInto = (path: string | undefined): Notifier | undefined =>
  path ? (alert) => appendFileSync(path, `${JSON.stringify(alert)}\n`) : undefined;

export function alertsIn(path: string): Alert[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Alert);
}
