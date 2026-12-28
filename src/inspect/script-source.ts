import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { ScriptInstall } from "~/inspect/install.ts";
import { bareHost } from "~/agent/web/destination.ts";
import { USER_AGENT } from "~/agent/web/network.ts";
import { visit } from "~/agent/web/visit.ts";
import { ownSource } from "~/inspect/own-scripts.ts";
import { bytesFrom, MOST_PACKED } from "~/inspect/registry.ts";
import { type Gathered, Refusal, type Services } from "~/inspect/types.ts";
import { messageOf } from "~/support/message-of.ts";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const LONGEST_QUERY = 200;
const FETCHED_WITHIN_MS = 60_000;
const CARRIES_A_VARIABLE = /[$`]|%24|%60/;

async function answered(url: URL, { network, limits, signal }: Services) {
  const within = AbortSignal.any([signal, AbortSignal.timeout(FETCHED_WITHIN_MS)]);
  const init = { headers: { "user-agent": USER_AGENT }, redirect: "manual", signal: within } as const;
  const response = await network.fetch(url.href, init);
  const location = response.headers.get("location");
  if (response.status < 300 || response.status >= 400 || location === null) return response;
  await response.body?.cancel();
  try {
    const next = new URL(location, url).href;
    return (await visit(next, { network, refusal: limits.siteBar }, within)).response;
  } catch (error) {
    signal.throwIfAborted();
    throw new Refusal(messageOf(error));
  }
}

async function downloaded(written: string, services: Services) {
  const url = URL.parse(written);
  if (!url || (url.protocol !== "https:" && !LOOPBACK.has(url.hostname))) {
    throw new Refusal("it does not come over HTTPS");
  }
  if (services.limits.isBare && (CARRIES_A_VARIABLE.test(written) || url.search.length > LONGEST_QUERY + 1)) {
    throw new Refusal("its address can carry data, so it is not fetched before your yes");
  }
  const bar = await services.limits.siteBar(bareHost(url));
  if (bar !== undefined) throw new Refusal(bar);
  return bytesFrom(await answered(url, services), MOST_PACKED);
}

async function local(path: string, { limits }: Services) {
  const hidden = limits.hiddenBy(path);
  if (hidden !== undefined) throw new Refusal(hidden);
  const file = Bun.file(path);
  if (file.size > MOST_PACKED) throw new Refusal("it is too big to read");
  return Buffer.from(await file.arrayBuffer());
}

async function kept(bytes: Uint8Array, sha256: string, home: string) {
  const path = join(home, "checked", `${sha256}.sh`);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, bytes, { mode: 0o600 });
  return { path, sha256 };
}

export async function scriptSource({ from }: ScriptInstall, services: Services, home: string): Promise<Gathered> {
  if (from.kind === "project") return ownSource(from.path, services.limits);
  const at = from.kind === "file" ? from.path : from.url;
  const name = basename(from.kind === "file" ? from.path : new URL(from.url).pathname) || "script";
  const bytes = from.kind === "file" ? await local(from.path, services) : await downloaded(from.url, services);
  const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  return {
    refused: [],
    candidates: [
      {
        name,
        key: `script:${at}`,
        print: sha256,
        copy: from.kind === "address" ? () => kept(bytes, sha256, home) : undefined,
        isAsked: true,
        wasHere: false,
        fetch: async (into) => {
          await Bun.write(join(into, "now", name), bytes, { mode: 0o600 });
          const isOwn = from.kind === "file";
          return { kind: "install script or recipe", name, folder: join(into, "now"), isOwn };
        },
      },
    ],
  };
}
