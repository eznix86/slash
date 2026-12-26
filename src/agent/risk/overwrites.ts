import { existsSync, lstatSync } from "node:fs";
import { basename, join } from "node:path";
import type { Invocation } from "~/agent/risk/invocations.ts";
import { followed, type Folders, areBroughtBack, isSink, placesOf } from "~/agent/risk/place.ts";
import { has, hasLetter } from "~/agent/risk/words.ts";
import { copyOf, replacedBy } from "~/agent/risk/written.ts";

const isFolder = (path: string) => existsSync(path) && lstatSync(path).isDirectory();

export function replacedPaths(invocation: Invocation) {
  const direct = placesOf(replacedBy(invocation), invocation).map((target) => followed(target.path));
  const copy = copyOf(invocation);
  if (!copy || has(invocation.args, "--no-clobber") || hasLetter(invocation.args, "n")) return direct;
  const copied = placesOf([copy.into], invocation).flatMap((into) => {
    const path = followed(into.path);
    return isFolder(path) ? copy.sources.map((source) => join(path, basename(source.text))) : [path];
  });
  return [...direct, ...copied];
}

export async function overwrites(invocation: Invocation, folders: Folders) {
  if (invocation.isRemote) return false;
  const logs = placesOf(invocation.overwritten, invocation)
    .map((target) => followed(target.path))
    .filter((path) => path.endsWith(".log"));
  for (const path of replacedPaths(invocation)) {
    if (logs.includes(path)) continue;
    if (!existsSync(path) || isSink(path) || isFolder(path)) continue;
    if (!(await areBroughtBack([path], folders))) return true;
  }
  return false;
}
