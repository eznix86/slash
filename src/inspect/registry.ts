import { USER_AGENT } from "~/agent/web/network.ts";
import { Refusal, type Services } from "~/inspect/types.ts";
import { isRecord } from "~/support/guards.ts";

export const PUBLIC_REGISTRY = "https://registry.npmjs.org";

const PUBLIC_HOSTS = [`${PUBLIC_REGISTRY}/`, "https://registry.yarnpkg.com/"];

export const MOST_PACKED = 60 * 1024 * 1024;
const MOST_LISTED = 80 * 1024 * 1024;
const ANSWER_WITHIN_MS = 60_000;

export type Version = { tarball: string; integrity: string; published: number | undefined };

export type Packument = { created: number | undefined; versions: Map<string, Version> };

export type Registry = ReturnType<typeof openRegistry>;

export async function bytesOf(url: string, most: number, { signal }: Pick<Services, "signal">) {
  const within = AbortSignal.any([signal, AbortSignal.timeout(ANSWER_WITHIN_MS)]);
  const response = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: within });
  return bytesFrom(response, most);
}

export async function bytesFrom(response: Response, most: number) {
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 404) throw new Refusal("it is not on the public registry");
    throw new Refusal(`the server answered ${response.status}`);
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of response.body ?? []) {
    length += chunk.length;
    if (length > most) throw new Refusal(`the download is over ${Math.floor(most / 1024 / 1024)} MB`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const time = (value: unknown) => (typeof value === "string" ? Date.parse(value) : undefined);

function packumentIn(source: string): Packument {
  const read: unknown = JSON.parse(source);
  const data = isRecord(read) ? read : {};
  const times = isRecord(data.time) ? data.time : {};
  const versions = Object.entries(isRecord(data.versions) ? data.versions : {}).flatMap(([version, value]) => {
    const dist = isRecord(value) && isRecord(value.dist) ? value.dist : {};
    if (typeof dist.tarball !== "string") return [];
    const sha1 = typeof dist.shasum === "string" ? `sha1-${Buffer.from(dist.shasum, "hex").toString("base64")}` : "";
    const integrity = typeof dist.integrity === "string" ? dist.integrity : sha1;
    return [[version, { tarball: dist.tarball, integrity, published: time(times[version]) }] as const];
  });
  return { created: time(times.created), versions: new Map(versions) };
}

export function isPublic(resolved: string | undefined, registry: string) {
  return !resolved || [`${registry}/`, ...PUBLIC_HOSTS].some((host) => resolved.startsWith(host));
}

export function isOwnTarball(url: string, { name, version }: { name: string; version: string }, registry: string) {
  const file = `${name.split("/").at(-1)}-${version.split("+")[0]}.tgz`;
  const address = url.split("#")[0]!.replace(/%2f/i, "/");
  return [`${registry}/`, ...PUBLIC_HOSTS].some((host) => address === `${host}${name}/-/${file}`);
}

const STRENGTH = ["sha512", "sha384", "sha256", "sha1"] as const;

export function matches(bytes: Uint8Array, integrity: string) {
  const hashes = integrity
    .trim()
    .split(/\s+/)
    .map((one) => /^(sha512|sha384|sha256|sha1)-([A-Za-z0-9+/=]+)/.exec(one));
  const strongest = STRENGTH.find((algorithm) => hashes.some((hash) => hash?.[1] === algorithm));
  if (!strongest) return false;
  const digest = new Bun.CryptoHasher(strongest).update(bytes).digest("base64");
  return hashes.some((hash) => hash?.[1] === strongest && hash[2] === digest);
}

export function openRegistry(services: Services) {
  const { registry } = services;
  const listed = new Map<string, Promise<Packument>>();

  function packument(name: string) {
    let found = listed.get(name);
    if (!found) {
      const url = `${registry}/${name.replace("/", "%2f")}`;
      found = bytesOf(url, MOST_LISTED, services).then((bytes) => packumentIn(bytes.toString("utf8")));
      listed.set(name, found);
    }
    return found;
  }

  async function tarball({ tarball: url }: Version, integrity: string) {
    const own = url.replace(`${PUBLIC_REGISTRY}/`, `${registry}/`);
    if (!own.startsWith(`${registry}/`)) throw new Refusal("its download is on another server");
    const bytes = await bytesOf(own, MOST_PACKED, services);
    if (!matches(bytes, integrity)) throw new Refusal("the download does not match its checksum");
    return bytes;
  }

  return { packument, tarball };
}
