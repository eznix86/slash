import { open } from "node:fs/promises";
import { isRecord } from "~/support/guards.ts";
import { messageOf } from "~/support/message-of.ts";
import { isVersion } from "~/updates/version.ts";

const RELEASES_URL = "https://api.github.com/repos/eznix86/slash/releases?per_page=100";
const DOWNLOAD_URL = "https://github.com/eznix86/slash/releases/download";
const ASKING_MS = 30_000;
const DOWNLOADING_MS = 600_000;

export type Sources = { releases: string; download: string };

export const releaseSources = (env: Record<string, string | undefined> = process.env): Sources => ({
  releases: env.SLASH_RELEASES_URL || RELEASES_URL,
  download: env.SLASH_DOWNLOAD_URL || DOWNLOAD_URL,
});

export type Downloading = (share: number | undefined) => void;

async function get(url: string, signal: AbortSignal, milliseconds: number) {
  const { host } = new URL(url);
  const response = await fetch(url, {
    headers: { "User-Agent": "slash" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(milliseconds)]),
  }).catch((error: unknown) => {
    throw new Error(`Could not reach ${host}: ${messageOf(error)}`, { cause: error });
  });
  if (response.ok) return response;
  await response.body?.cancel();
  throw new Error(`${host} answered ${response.status}`);
}

export async function releasedVersions(sources: Sources, signal: AbortSignal) {
  const releases: unknown = await (await get(sources.releases, signal, ASKING_MS)).json();
  if (!Array.isArray(releases)) throw new Error("The list of releases could not be read");
  return releases.flatMap((release: unknown) => {
    if (!isRecord(release) || release.draft !== false || typeof release.tag_name !== "string") return [];
    const version = release.tag_name.replace(/^v/, "");
    return release.tag_name.startsWith("v") && isVersion(version) ? [version] : [];
  });
}

export async function publishedSum(url: string, signal: AbortSignal) {
  const [sum = ""] = (await (await get(url, signal, ASKING_MS)).text()).trim().split(/\s+/);
  if (!/^[0-9a-f]{64}$/i.test(sum)) throw new Error("The checksum of the download could not be read");
  return sum.toLowerCase();
}

export async function saveDownload(url: string, path: string, signal: AbortSignal, downloading: Downloading) {
  const response = await get(url, signal, DOWNLOADING_MS);
  const total = Number(response.headers.get("content-length")) || undefined;
  const sum = new Bun.CryptoHasher("sha256");
  await using file = await open(path, "w", 0o600);
  let received = 0;
  for await (const chunk of response.body ?? []) {
    sum.update(chunk);
    await file.writeFile(chunk);
    received += chunk.length;
    downloading(total && Math.min(1, received / total));
  }
  signal.throwIfAborted();
  return sum.digest("hex");
}
