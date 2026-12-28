import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { LOCK_NAMES, type Locked, lockEntries } from "~/inspect/lock-files.ts";
import { isRecord } from "~/support/guards.ts";
import { parsedJson } from "~/support/parsed-json.ts";

export type LocalPackage = { name: string; version: string; integrity?: string };

export type LocalBinary = { kind: "none" } | { kind: "unowned" } | { kind: "owned"; local: LocalPackage };

const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");

function lockedIn(folder: string): Locked[] {
  return LOCK_NAMES.flatMap((name) => {
    const text = read(join(folder, name));
    try {
      return text === "" ? [] : lockEntries(name, text);
    } catch {
      return [];
    }
  });
}

function integrityOf(folder: string, { name, version }: LocalPackage) {
  const installed = parsedJson(read(join(folder, "node_modules", ".package-lock.json")));
  const packages = isRecord(installed) && isRecord(installed.packages) ? installed.packages : {};
  const entry = packages[`node_modules/${name}`];
  if (isRecord(entry) && entry.version === version && typeof entry.integrity === "string") return entry.integrity;
  return lockedIn(folder).find((one) => one.name === name && one.version === version)?.integrity;
}

function ownerOf(folder: string, link: string): LocalBinary {
  if (!existsSync(link)) return { kind: "unowned" };
  const modules = realpathSync(join(folder, "node_modules"));
  const parts = relative(modules, realpathSync(link)).split(sep);
  const directory = parts.slice(0, parts[0]?.startsWith("@") ? 2 : 1).join("/");
  if (parts[0] === ".." || parts[0] === ".bin") return { kind: "unowned" };
  const manifest = parsedJson(read(join(modules, directory, "package.json")));
  if (!isRecord(manifest)) return { kind: "unowned" };
  const { name, version } = manifest;
  if (typeof name !== "string" || typeof version !== "string") return { kind: "unowned" };
  const local = { name, version };
  return { kind: "owned", local: { ...local, integrity: integrityOf(folder, local) } };
}

export function localBinary(spec: string, folder: string): LocalBinary {
  const link = join(folder, "node_modules", ".bin", spec);
  if (lstatSync(link, { throwIfNoEntry: false })) return ownerOf(folder, link);
  const parent = dirname(folder);
  return parent === folder ? { kind: "none" } : localBinary(spec, parent);
}
