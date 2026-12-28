import { printable } from "~/inspect/ask.ts";
import type { Named } from "~/inspect/install.ts";
import { elsewhere, fromElsewhere } from "~/inspect/registries.ts";
import { isRegistryRange } from "~/inspect/specs.ts";
import type { Finding } from "~/inspect/types.ts";
import { USER_AGENT } from "~/agent/web/network.ts";
import { isRecord } from "~/support/guards.ts";

const BARRED = "slash-barred-dependency";
const FIELDS = ["dependencies", "optionalDependencies", "peerDependencies"] as const;

function barred(version: unknown) {
  if (!isRecord(version)) return version;
  const isExotic = FIELDS.flatMap((field) => Object.values(isRecord(version[field]) ? version[field] : {})).some(
    (range) => typeof range !== "string" || !isRegistryRange(range),
  );
  if (!isExotic) return version;
  const { optionalDependencies: _optional, peerDependencies: _peers, ...kept } = version;
  return { ...kept, dependencies: { [BARRED]: "1.0.0" } };
}

const NOT_LOOKED_UP = "it could not be looked up on the public registry";
const NOT_PUBLIC = "it does not come from the public registry";

type Proxied = { registry: string; registries: Named[]; signal: AbortSignal };

export function barringProxy({ registry, registries, signal }: Proxied) {
  const failed = new Map<string, Finding>();
  const fail = (name: string, finding: string) => {
    const shown = name === BARRED ? "a dependency" : printable(name);
    failed.set(name, { name: shown, finding: name === BARRED ? NOT_PUBLIC : finding, file: "" });
  };

  async function packumentOf(name: string, asked: string, accept: string) {
    const host = elsewhere(name, registries, registry);
    if (host) return { status: 404, why: fromElsewhere(host) };
    const headers = { accept, "user-agent": USER_AGENT };
    const response = await fetch(`${registry}${asked}`, { headers, signal });
    if (!response.ok) return { status: response.status, why: NOT_LOOKED_UP };
    const packument: unknown = await response.json();
    if (!isRecord(packument) || !isRecord(packument.versions)) return { status: 502, why: NOT_LOOKED_UP };
    const versions = Object.entries(packument.versions).map(([version, listed]) => [version, barred(listed)]);
    return { packument: { ...packument, versions: Object.fromEntries(versions) } };
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const { pathname, search } = new URL(request.url);
      if (request.method !== "GET") return new Response("", { status: 405 });
      const accept = request.headers.get("accept") ?? "application/json";
      if (pathname.includes("/-/")) {
        const headers = { accept, "user-agent": USER_AGENT };
        const response = await fetch(`${registry}${pathname}${search}`, { headers, signal });
        return new Response(response.body, { status: response.status });
      }
      const name = decodeURIComponent(pathname.slice(1));
      try {
        const found = await packumentOf(name, `${pathname}${search}`, accept);
        if ("packument" in found) return Response.json(found.packument);
        fail(name, found.why);
        return new Response("", { status: found.status });
      } catch {
        fail(name, NOT_LOOKED_UP);
        return new Response("", { status: 502 });
      }
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    refused: () => [...failed.values()],
    [Symbol.asyncDispose]: () => server.stop(true),
  };
}
