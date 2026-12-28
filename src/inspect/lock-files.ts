import { isRecord } from "~/support/guards.ts";

export type Locked = {
  name: string;
  version: string;
  integrity?: string;
  resolved?: string;
  bundled?: { owner: Locked; inside: string };
};

export const LOCK_NAMES = [
  "npm-shrinkwrap.json",
  "package-lock.json",
  "bun.lock",
  "bun.lockb",
  "pnpm-lock.yaml",
  "yarn.lock",
] as const;

export type LockName = (typeof LOCK_NAMES)[number];

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);

const record = (value: unknown) => (isRecord(value) ? value : {});

function known(version: unknown, versions: unknown[]) {
  if (!versions.includes(version)) throw new Error("the lock file has a version that is not known");
}

function npmLock(source: string): Locked[] {
  const lock = record(JSON.parse(source));
  known(lock.lockfileVersion, [2, 3]);
  if (!isRecord(lock.packages)) throw new Error("the lock file is of an old kind");
  const packages = lock.packages;
  function bundledIn(path: string): Locked["bundled"] {
    let above = path;
    while (above.includes("/node_modules/")) {
      above = above.slice(0, above.lastIndexOf("/node_modules/"));
      const found = record(packages[above]);
      if (found.inBundle === true) continue;
      const name = text(found.name) ?? above.slice(above.lastIndexOf("node_modules/") + "node_modules/".length);
      const owner = { name, version: text(found.version) ?? "" };
      const rest = { integrity: text(found.integrity), resolved: text(found.resolved) };
      return above.includes("node_modules/")
        ? { owner: { ...owner, ...rest }, inside: path.slice(above.length + 1) }
        : undefined;
    }
    return undefined;
  }
  return Object.entries(packages).flatMap(([path, value]): Locked[] => {
    const entry = record(value);
    const at = path.lastIndexOf("node_modules/");
    if (at < 0) return [];
    const name = text(entry.name) ?? path.slice(at + "node_modules/".length);
    const resolved = text(entry.resolved);
    if (entry.link === true) {
      if (isRecord(packages[resolved ?? ""]) && !resolved?.startsWith("..")) return [];
      return [{ name, version: "", resolved: `file:${resolved ?? ""}` }];
    }
    const bundled = entry.inBundle === true ? bundledIn(path) : undefined;
    return [{ name, version: text(entry.version) ?? "", integrity: text(entry.integrity), resolved, bundled }];
  });
}

function split(id: string) {
  const at = id.indexOf("@", 1);
  return at < 0 ? { name: id, version: "" } : { name: id.slice(0, at), version: id.slice(at + 1) };
}

function bunLock(source: string): Locked[] {
  const lock = record(Bun.JSONC.parse(source));
  known(lock.lockfileVersion, [0, 1, 2]);
  return Object.values(record(lock.packages)).flatMap((value): Locked[] => {
    if (!Array.isArray(value)) return [];
    const { name, version } = split(String(value[0]));
    if (version.startsWith("workspace:")) return [];
    if (!/^\d/.test(version)) return [{ name, version, resolved: version }];
    return [{ name, version, resolved: text(value[1]), integrity: text(value[3]) }];
  });
}

function pnpmLock(source: string): Locked[] {
  const lock = record(Bun.YAML.parse(source));
  known(String(lock.lockfileVersion).split(".")[0], ["6", "9"]);
  return Object.entries(record(lock.packages)).flatMap(([key, value]) => {
    const { name, version } = split(key.replace(/^\//, "").replace(/\(.*$/, ""));
    const resolution = record(record(value).resolution);
    const resolved = /^\d/.test(version) ? text(resolution.tarball) : version;
    return [{ name, version, resolved, integrity: text(resolution.integrity) }];
  });
}

const unquoted = (value: string) => value.trim().replace(/^"|"$/g, "");

function yarnEntry(block: string): Locked[] {
  const [header = "", ...lines] = block.split("\n");
  if (!header.endsWith(":") || header.startsWith("__metadata") || header.startsWith(" ")) return [];
  const spec = unquoted(header.slice(0, -1).split(", ")[0]!);
  const field = (name: string) => {
    const line = lines.find((one) => new RegExp(`^  ${name}:? `).test(one));
    return line && unquoted(line.replace(new RegExp(`^  ${name}:? `), ""));
  };
  const resolution = field("resolution");
  if (resolution?.includes("@workspace:")) return [];
  const version = field("version") ?? "";
  if (resolution !== undefined) {
    const { name, version: from } = split(resolution);
    return [{ name, version, resolved: from.startsWith("npm:") ? undefined : from }];
  }
  const { name, version: range } = split(spec);
  const real = range.startsWith("npm:") ? split(range.slice(4)).name : name;
  const [resolved, sha1] = (field("resolved") ?? "").split("#");
  const integrity = field("integrity") ?? (sha1 ? `sha1-${Buffer.from(sha1, "hex").toString("base64")}` : undefined);
  return [{ name: real, version, resolved: resolved || `${range}`, integrity }];
}

function yarnLock(source: string): Locked[] {
  const version = /^__metadata:\n(?:  .*\n)*?  version: "?(\d+)/m.exec(source)?.[1];
  if (version !== undefined) known(Number(version), [4, 5, 6, 7, 8]);
  return source.split(/\n\n+/).flatMap((block) => yarnEntry(block.replace(/^(#.*\n)+/, "")));
}

function binaryLock(): Locked[] {
  throw new Error("the lock file is binary");
}

const PARSERS = {
  "npm-shrinkwrap.json": npmLock,
  "package-lock.json": npmLock,
  "bun.lock": bunLock,
  "pnpm-lock.yaml": pnpmLock,
  "bun.lockb": binaryLock,
  "yarn.lock": yarnLock,
} satisfies Record<LockName, (source: string) => Locked[]>;

export const lockEntries = (name: LockName, source: string): Locked[] => PARSERS[name](source);
