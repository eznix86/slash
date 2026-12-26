import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const ARCHIVE = "slash-test";

export const printing = (version: string) => `#!/bin/sh\necho ${version}\n`;

type Release = {
  program?: string;
  draft?: boolean;
  sum?: string;
  stalls?: boolean;
  inside?: string;
  owner?: number;
};

export function servedReleases() {
  const releases = new Map<string, { archive: Uint8Array; sum: string; draft: boolean; stalls: boolean }>();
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
      if (!release || file !== `${ARCHIVE}.tar.gz`) return new Response("Not found", { status: 404 });
      if (!release.stalls) return new Response(release.archive);
      const beginning = release.archive.slice(0, 10);
      return new Response(new ReadableStream({ start: (stream) => stream.enqueue(beginning) }));
    },
  });
  const url = server.url.href.replace(/\/$/, "");

  return {
    asked,
    sources: { releases: `${url}/releases`, download: `${url}/download` },
    env: { SLASH_RELEASES_URL: `${url}/releases`, SLASH_DOWNLOAD_URL: `${url}/download` },
    async publish(version: string, how: Release = {}) {
      const { program = printing(version), draft = false, stalls = false, inside = "slash", sum, owner } = how;
      const folder = await mkdtemp(join(tmpdir(), "pi-release-"));
      await mkdir(join(folder, "content"));
      await writeFile(join(folder, "content", inside), program);
      await chmod(join(folder, "content", inside), 0o755);
      const isGnu = (await Bun.$`tar --version`.text()).includes("GNU");
      const owned = owner === undefined ? [] : isGnu ? [`--owner=${owner}`] : ["--uid", `${owner}`];
      await Bun.$`tar ${owned} -czf ${join(folder, "archive")} -C ${join(folder, "content")} ${inside}`.quiet();
      const archive = new Uint8Array(await readFile(join(folder, "archive")));
      const actual = new Bun.CryptoHasher("sha256").update(archive).digest("hex");
      releases.set(version, { archive, sum: sum ?? actual, draft, stalls });
      await rm(folder, { recursive: true, force: true });
    },
    stop: () => server.stop(true),
  };
}
