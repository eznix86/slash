import { gzipSync } from "node:zlib";

export type Member = { path: string; body?: string | Uint8Array; type?: string; link?: string };

export type Published = {
  files?: Record<string, string>;
  members?: Member[];
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  daysOld?: number;
  redirect?: string;
  integrity?: string;
};

export type Packages = Record<string, Record<string, Published>>;

const DAY_MS = 86_400_000;

function header({ path, type = "0", link = "" }: Member, size: number) {
  const block = Buffer.alloc(512);
  block.write(path, 0, 100);
  block.write("0000644\0", 100);
  block.write("0000000\0", 108);
  block.write("0000000\0", 116);
  block.write(`${size.toString(8).padStart(11, "0")}\0`, 124);
  block.write("00000000000\0", 136);
  block.write("        ", 148);
  block.write(type, 156);
  block.write(link, 157, 100);
  block.write("ustar\u000000", 257);
  const sum = block.reduce((total, byte) => total + byte, 0);
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return block;
}

export function tarball(members: Member[]) {
  const blocks = members.flatMap((member) => {
    const body = Buffer.from(member.body ?? "");
    return [header(member, body.length), body, Buffer.alloc((512 - (body.length % 512)) % 512)];
  });
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

function packed(name: string, version: string, published: Published) {
  const { files = {}, members = [], scripts, dependencies, optionalDependencies } = published;
  const manifest = JSON.stringify({ name, version, main: "index.js", scripts, dependencies, optionalDependencies });
  const all = { "package.json": manifest, "index.js": "module.exports = 1;\n", ...files };
  return tarball([...Object.entries(all).map(([path, body]) => ({ path: `package/${path}`, body })), ...members]);
}

export function fakeRegistry(packages: Packages = {}) {
  const requests: string[] = [];
  const malicious = new Map<string, string>();
  const state = { isReportingDown: false };

  function packument(name: string, origin: string) {
    const versions = Object.entries(packages[name]!);
    const listed = versions.map(([version, published]) => {
      const bytes = packed(name, version, published);
      const sha1 = new Bun.CryptoHasher("sha1").update(bytes).digest("hex");
      const sha512 = new Bun.CryptoHasher("sha512").update(bytes).digest("base64");
      const file = `${name.split("/").at(-1)}-${version}.tgz`;
      const dist = {
        tarball: `${origin}/${name}/-/${file}`,
        integrity: published.integrity ?? `sha512-${sha512}`,
        shasum: sha1,
      };
      const { dependencies, optionalDependencies, scripts } = published;
      return [version, { name, version, dependencies, optionalDependencies, scripts, dist }] as const;
    });
    const dates = versions.map(([version, { daysOld = 400 }]) => [
      version,
      new Date(Date.now() - daysOld * DAY_MS).toISOString(),
    ]);
    return {
      name,
      "dist-tags": { latest: versions.at(-1)![0] },
      versions: Object.fromEntries(listed),
      time: { created: dates[0]![1], modified: dates.at(-1)![1], ...Object.fromEntries(dates) },
    };
  }

  async function reports(request: Request) {
    const { queries } = (await request.json()) as { queries: { package: { name: string }; version: string }[] };
    const results = queries.map((query) => {
      const id = malicious.get(`${query.package.name}@${query.version}`);
      return id ? { vulns: [{ id }] } : {};
    });
    return Response.json({ results });
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const { pathname, origin } = new URL(request.url);
      const path = decodeURIComponent(pathname).slice(1);
      requests.push(path);
      if (path === "v1/querybatch") {
        return state.isReportingDown ? new Response("down", { status: 500 }) : reports(request);
      }
      if (path.startsWith("scripts/")) {
        const { redirect, files } = packages.scripts?.[path.slice("scripts/".length)] ?? {};
        if (redirect !== undefined) return Response.redirect(redirect, 302);
        const script = files?.script;
        return script === undefined ? new Response("", { status: 404 }) : new Response(script);
      }
      const [name, file] = path.split("/-/");
      if (!Object.hasOwn(packages, name!)) return Response.json({ error: "Not found" }, { status: 404 });
      if (file === undefined) return Response.json(packument(name!, origin));
      const version = file.slice(`${name!.split("/").at(-1)}-`.length, -".tgz".length);
      const published = packages[name!]![version];
      return published ? new Response(packed(name!, version, published)) : new Response("", { status: 404 });
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    packages,
    requests,
    malicious,
    state,
    downloads: () => requests.filter((path) => path.endsWith(".tgz")).map((path) => path.split("/-/")[1]!),
    stop: () => server.stop(true),
  };
}
