import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { calledScripts, MOST_CALLED } from "~/inspect/called.ts";
import type { ScriptInstall } from "~/inspect/install.ts";
import { visit } from "~/agent/web/visit.ts";
import { ownSource } from "~/inspect/own-scripts.ts";
import { bytesFrom, MOST_PACKED } from "~/inspect/registry.ts";
import { type Gathered, Refusal, type Services } from "~/inspect/types.ts";
import { messageOf } from "~/support/message-of.ts";

const LONGEST_QUERY = 200;
const FETCHED_WITHIN_MS = 60_000;
const CARRIES_A_VARIABLE = /[$`]|%24|%60/;

async function visited(url: URL, { network, limits, signal }: Services) {
  const within = AbortSignal.any([signal, AbortSignal.timeout(FETCHED_WITHIN_MS)]);
  try {
    return (await visit(url.href, { network, refusal: limits.siteBar }, within)).response;
  } catch (error) {
    signal.throwIfAborted();
    throw new Refusal(messageOf(error));
  }
}

async function downloaded(written: string, services: Services) {
  const url = URL.parse(written);
  if (url?.protocol !== "https:") throw new Refusal("it does not come over HTTPS");
  if (services.limits.isBare && (CARRIES_A_VARIABLE.test(written) || url.search.length > LONGEST_QUERY + 1)) {
    throw new Refusal("its address can carry data, so it is not fetched before your yes");
  }
  return bytesFrom(await visited(url, services), MOST_PACKED);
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

const hashOf = (...parts: (string | Uint8Array)[]) => {
  const hasher = new Bun.CryptoHasher("sha256");
  for (const part of parts) hasher.update(part);
  return hasher.digest("hex");
};

async function calledBy(from: ScriptInstall["from"], services: Services) {
  if (from.kind !== "file") return { others: [], unread: [] };
  const { files, unread } = calledScripts(from.path, from.cwd);
  if (files.length > MOST_CALLED) {
    throw new Refusal(`it calls more than ${MOST_CALLED} scripts, which are not all read`);
  }
  const others = await Promise.all(files.map(async (path) => ({ path, bytes: await local(path, services) })));
  return { others, unread };
}

export async function scriptSource({ from }: ScriptInstall, services: Services, home: string): Promise<Gathered> {
  if (from.kind === "project") return ownSource(from.path, services.limits);
  const at = from.kind === "file" ? from.path : from.url;
  const name = basename(from.kind === "file" ? from.path : new URL(from.url).pathname) || "script";
  const bytes = from.kind === "file" ? await local(from.path, services) : await downloaded(from.url, services);
  const { others, unread } = await calledBy(from, services);
  const sha256 = hashOf(bytes);
  const print = others.length === 0 ? sha256 : hashOf(sha256, ...others.map((one) => hashOf(one.bytes)));
  return {
    refused: [],
    candidates: [
      {
        name,
        key: `script:${at}`,
        print,
        copy: from.kind === "address" ? () => kept(bytes, sha256, home) : undefined,
        isAsked: true,
        wasHere: false,
        fetch: async (into) => {
          const folder = join(into, "now");
          await Bun.write(join(folder, name), bytes, { mode: 0o600 });
          for (const [index, other] of others.entries()) {
            await Bun.write(join(folder, "called", String(index), basename(other.path)), other.bytes, { mode: 0o600 });
          }
          const isOwn = from.kind === "file";
          return { kind: "install script or recipe", name, folder, isOwn, notRead: unread };
        },
      },
    ],
  };
}
