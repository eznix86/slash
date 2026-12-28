import { isIP } from "node:net";
import type { Entry, Lists } from "~/sandbox/own-rules.ts";

const NOT_IN_A_HOST = /[\s/\\@?#%]/;
const MAPPED = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/;

const bare = (host: string) => host.replace(/^\[(.*)\]$/, "$1").replace(/\.+$/, "");

function dotted(high: string, low: string) {
  const parts = [high, low].map((part) => Number.parseInt(part, 16));
  return parts.flatMap((part) => [part >> 8, part & 255]).join(".");
}

export function canonicalHost(written: string) {
  const host = bare(written);
  if (NOT_IN_A_HOST.test(host)) return undefined;
  const parsed = URL.parse(`http://${host.includes(":") ? `[${host}]` : host}`)?.hostname;
  if (parsed === undefined) return undefined;
  const found = bare(parsed);
  const [, high, low] = MAPPED.exec(found) ?? [];
  return high !== undefined && low !== undefined ? dotted(high, low) : found;
}

const NAME = /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/;

export function ruleHost(written: string) {
  const isWildcard = written.startsWith("*.");
  const rest = isWildcard ? written.slice(2) : written;
  if (!isWildcard && rest.includes(":") && isIP(bare(rest)) !== 6) return undefined;
  const host = canonicalHost(rest);
  if (host === undefined || (!isIP(host) && !NAME.test(host))) return undefined;
  if (isWildcard) return isIP(host) || rest.startsWith("[") ? undefined : `*.${host}`;
  return host;
}

const plain = (host: string) => canonicalHost(host) ?? host.toLowerCase();

function covers({ value }: Entry, host: string) {
  if (value === "*") return true;
  if (value.startsWith("*.")) return plain(host).endsWith(`.${plain(value.slice(2))}`);
  return plain(host) === plain(value);
}

export type SiteRuling = { kind: "denied"; by: Entry } | { kind: "allowed" } | { kind: "open" };

export function siteRuling({ allow, deny }: Pick<Lists, "allow" | "deny">, host: string): SiteRuling {
  const by = deny.find((entry) => covers(entry, host));
  if (by) return { kind: "denied", by };
  return allow.some((entry) => covers(entry, host)) ? { kind: "allowed" } : { kind: "open" };
}
