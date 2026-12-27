import { open } from "node:fs/promises";
import { isRecord } from "~/support/guards.ts";
import { messageOf } from "~/support/message-of.ts";
import { parsedJson } from "~/support/parsed-json.ts";
import { PUBLIC_KEY } from "~/updates/public-key.ts";
import { isVersion } from "~/updates/version.ts";

const RELEASES_URL = "https://api.github.com/repos/eznix86/slash/releases?per_page=100";
const DOWNLOAD_URL = "https://github.com/eznix86/slash/releases/download";
const ASKING_MS = 30_000;
const DOWNLOADING_MS = 600_000;
const LIST_BYTES = 5 * 1024 * 1024;
const SUM_BYTES = 1024;
const SIGNATURE_BYTES = 1024;
const ARCHIVE_BYTES = 300 * 1024 * 1024;

export type Sources = { releases: string; download: string; publicKey: string };

export const releaseSources = (env: Record<string, string | undefined> = process.env): Sources => ({
  releases: env.SLASH_RELEASES_URL || RELEASES_URL,
  download: env.SLASH_DOWNLOAD_URL || DOWNLOAD_URL,
  publicKey: PUBLIC_KEY,
});

export type Downloading = (share: number | undefined) => void;

class Refused extends Error {
  constructor(
    host: string,
    readonly status: number,
  ) {
    super(`${host} answered ${status}`);
  }
}

async function get(url: string, signal: AbortSignal, milliseconds: number) {
  const { host } = new URL(url);
  const response = await fetch(url, {
    headers: { "User-Agent": "slash" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(milliseconds)]),
  }).catch((error: unknown) => {
    throw new Error(`Could not reach ${host}, check your network: ${messageOf(error)}`, { cause: error });
  });
  if (response.ok) return response;
  await response.body?.cancel();
  throw new Refused(host, response.status);
}

async function* bodyOf(response: Response, most: number) {
  let received = 0;
  for await (const chunk of response.body ?? []) {
    received += chunk.length;
    if (received > most) throw new Error(`${new URL(response.url).host} sent more than ${most} bytes`);
    yield chunk;
  }
}

async function textFrom(url: string, signal: AbortSignal, most: number) {
  const response = await get(url, signal, ASKING_MS);
  const chunks = await Array.fromAsync(bodyOf(response, most));
  return Buffer.concat(chunks).toString();
}

export async function releasedVersions(sources: Sources, signal: AbortSignal) {
  const releases = parsedJson(await textFrom(sources.releases, signal, LIST_BYTES));
  if (!Array.isArray(releases)) throw new Error("The list of releases could not be read");
  return releases.flatMap((release: unknown) => {
    if (!isRecord(release) || release.draft !== false || typeof release.tag_name !== "string") return [];
    const version = release.tag_name.replace(/^v/, "");
    return release.tag_name.startsWith("v") && isVersion(version) ? [version] : [];
  });
}

export async function publishedSum(url: string, signal: AbortSignal) {
  const [sum = ""] = (await textFrom(url, signal, SUM_BYTES)).trim().split(/\s+/);
  if (!/^[0-9a-f]{64}$/i.test(sum)) throw new Error("The checksum of the download could not be read");
  return sum.toLowerCase();
}

export async function publishedSignature(url: string, signal: AbortSignal) {
  try {
    return await textFrom(url, signal, SIGNATURE_BYTES);
  } catch (error) {
    if (error instanceof Refused && error.status === 404) return undefined;
    throw error;
  }
}

export async function saveDownload(url: string, path: string, signal: AbortSignal, downloading: Downloading) {
  const response = await get(url, signal, DOWNLOADING_MS);
  const total = Number(response.headers.get("content-length")) || undefined;
  const sum = new Bun.CryptoHasher("sha256");
  await using file = await open(path, "w", 0o600);
  let received = 0;
  for await (const chunk of bodyOf(response, ARCHIVE_BYTES)) {
    sum.update(chunk);
    await file.writeFile(chunk);
    received += chunk.length;
    downloading(total && Math.min(1, received / total));
  }
  signal.throwIfAborted();
  return sum.digest("hex");
}
