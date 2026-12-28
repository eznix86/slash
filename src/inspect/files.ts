import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { CODE } from "~/inspect/patterns.ts";
import { isRegistryRange } from "~/inspect/specs.ts";
import { parsedJson } from "~/support/parsed-json.ts";
import { isRecord } from "~/support/guards.ts";

export const MOST_SCANNED = 20_000_000;

export type Source = { text: string; binary: boolean; size: number; isCut: boolean };

export type Files = Map<string, Source>;

export async function filesIn(folder: string): Promise<Files> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const paths = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1))
    .sort((left, right) => left.localeCompare(right));
  const files: Files = new Map();
  for (const path of paths) {
    const file = Bun.file(join(folder, path));
    const bytes = new Uint8Array(await file.slice(0, MOST_SCANNED).arrayBuffer());
    const binary = bytes.subarray(0, 8192).includes(0) && !CODE.test(path);
    const text = binary ? "" : new TextDecoder().decode(bytes);
    files.set(path, { text, binary, size: file.size, isCut: !binary && file.size > MOST_SCANNED });
  }
  return files;
}

export type Manifest = {
  main?: string;
  bin: string[];
  scripts: Record<string, string>;
  remote: string[];
};

const textsIn = (value: unknown) =>
  Object.entries(isRecord(value) ? value : {}).flatMap(([name, one]) =>
    typeof one === "string" ? [[name, one] as const] : [],
  );

export function manifestIn(files: Files, path = "package.json"): Manifest {
  const read = parsedJson(files.get(path)?.text ?? "");
  const { main, bin, scripts, dependencies, optionalDependencies } = isRecord(read) ? read : {};
  const bins = typeof bin === "string" ? [bin] : textsIn(bin).map(([, target]) => target);
  const remote = [...textsIn(dependencies), ...textsIn(optionalDependencies)]
    .filter(([, spec]) => !isRegistryRange(spec))
    .map(([name, spec]) => `${name} -> ${spec}`);
  return {
    main: typeof main === "string" ? main : undefined,
    bin: bins,
    scripts: Object.fromEntries(textsIn(scripts)),
    remote,
  };
}

export function fileAt(files: Files, from: string, target: string) {
  const path = join(from, target);
  const own = [path, `${path}.js`].find((one) => files.has(one));
  if (own !== undefined) return own;
  const { main } = manifestIn(files, join(path, "package.json"));
  const named = main === undefined ? undefined : join(path, main);
  const inMain = named === undefined ? [] : [named, `${named}.js`, join(named, "index.js")];
  return [...inMain, join(path, "index.js")].find((one) => files.has(one));
}
