import { readlinkSync } from "node:fs";

export const zoneAtStart = { TZ: process.env.TZ };

export function zoneOfTheMac(given: string | undefined, link = "/etc/localtime") {
  if (given !== undefined) return undefined;
  try {
    return readlinkSync(link).split("zoneinfo/")[1];
  } catch {
    return undefined;
  }
}
