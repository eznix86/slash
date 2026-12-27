import { chmod, chown, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newKeys, signatureOf } from "~/updates/signature.ts";

export const ARCHIVE = "slash-test";

export const keys = newKeys();

export const printing = (version: string) => `#!/bin/sh\necho ${version}\n`;

type Release = {
  program?: string;
  draft?: boolean;
  sum?: string;
  stalls?: boolean;
  inside?: string;
  owner?: number;
  signed?: { version?: string; archive?: string; privateKey?: string; text?: string } | "not" | "as before";
};

type Served = { archive: Uint8Array; sum: string; signature?: string; draft: boolean; stalls: boolean };

export function servedReleases() {
  const releases = new Map<string, Served>();
  const asked: { path: string; headers: Record<string, string> }[] = [];
  const server = Bun.serve({
    port: 0,
    idleTimeout: 60,
    fetch(request) {
      const { pathname } = new URL(request.url);
      asked.push({ path: pathname, headers: Object.fromEntries(request.headers) });
      if (pathname === "/releases") {
        return Response.json([...releases].map(([version, { draft }]) => ({ tag_name: `v${version}`, draft })));
      }
      const [, version = "", file] = /^\/download\/v([^/]+)\/(.+)$/.exec(pathname) ?? [];
      const release = releases.get(version);
      if (release && file === `${ARCHIVE}.tar.gz.sha256`) return new Response(`${release.sum}  ${ARCHIVE}.tar.gz\n`);
      if (release?.signature !== undefined && file === `${ARCHIVE}.tar.gz.sig`)
        return new Response(`${release.signature}\n`);
      if (!release || file !== `${ARCHIVE}.tar.gz`) return new Response("Not found", { status: 404 });
      if (!release.stalls) return new Response(release.archive);
      const beginning = release.archive.slice(0, 10);
      return new Response(new ReadableStream({ start: (stream) => stream.enqueue(beginning) }));
    },
  });
  const url = server.url.href.replace(/\/$/, "");

  function signatureFor(version: string, sum: string, signed: Release["signed"] = {}) {
    if (signed === "not") return undefined;
    if (signed === "as before") return releases.get(version)?.signature;
    if (signed.text !== undefined) return signed.text;
    const { privateKey = keys.privateKey, archive = `${ARCHIVE}.tar.gz` } = signed;
    return signatureOf({ version: signed.version ?? version, archive, sum }, privateKey);
  }

  return {
    asked,
    sources: { releases: `${url}/releases`, download: `${url}/download`, publicKey: keys.publicKey },
    env: { SLASH_RELEASES_URL: `${url}/releases`, SLASH_DOWNLOAD_URL: `${url}/download` },
    async publish(version: string, how: Release = {}) {
      const { program = printing(version), draft = false, stalls = false, inside = "slash", sum, owner, signed } = how;
      const folder = await mkdtemp(join(tmpdir(), "pi-release-"));
      await mkdir(join(folder, "content"));
      await writeFile(join(folder, "content", inside), program);
      await chmod(join(folder, "content", inside), 0o755);
      if (owner !== undefined) await chown(join(folder, "content", inside), owner, owner);
      await Bun.$`tar -czf ${join(folder, "archive")} -C ${join(folder, "content")} ${inside}`.quiet();
      const archive = new Uint8Array(await readFile(join(folder, "archive")));
      const actual = new Bun.CryptoHasher("sha256").update(archive).digest("hex");
      const signature = signatureFor(version, actual, signed);
      releases.set(version, { archive, sum: sum ?? actual, signature, draft, stalls });
      await rm(folder, { recursive: true, force: true });
    },
    stop: () => server.stop(true),
  };
}
