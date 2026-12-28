import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { ScriptInstall } from "~/inspect/install.ts";
import { bytesOf, MOST_PACKED } from "~/inspect/registry.ts";
import { type Gathered, Refusal, type Services } from "~/inspect/types.ts";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

async function downloaded(url: string, services: Services) {
  const parsed = URL.parse(url);
  if (!parsed || (parsed.protocol !== "https:" && !LOOPBACK.has(parsed.hostname))) {
    throw new Refusal("it does not come over HTTPS");
  }
  return bytesOf(url, MOST_PACKED, services);
}

async function local(path: string) {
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
  const at = from.kind === "file" ? from.path : from.url;
  const name = basename(from.kind === "file" ? from.path : new URL(from.url).pathname) || "script";
  const bytes = from.kind === "file" ? await local(from.path) : await downloaded(from.url, services);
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
