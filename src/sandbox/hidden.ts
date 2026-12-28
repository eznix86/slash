import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import type { Entry } from "~/sandbox/own-rules.ts";
import { escaped, foldersIn, spellings } from "~/sandbox/rule-files.ts";
import { isWithin } from "~/support/within.ts";

export type Copy = { original: string; copy: string };

type Given = { hide: readonly Entry[]; slashHome: string; project: string | undefined; copy?: Copy };

const folded = (path: string) => (process.platform === "darwin" ? path.toLowerCase() : path);

export const isUnder = (paths: readonly string[], folders: readonly string[]) =>
  paths.some((path) => folders.some((folder) => isWithin(folded(path), folded(folder))));

function inCopy(path: string, { original, copy }: Copy) {
  return spellings([original]).flatMap((root) => {
    if (isUnder([root], [path])) return [copy];
    return isUnder([path], [root]) ? [join(copy, relative(root, path))] : [];
  });
}

export function hiddenPlaces({ hide, slashHome, project, copy }: Given) {
  const places = hide.flatMap((entry) => {
    const here = spellings([entry.value]);
    const copied = copy ? here.flatMap((path) => inCopy(path, copy)) : [];
    return spellings([...here, ...copied]).map((path) => ({ path, entry }));
  });
  const [first] = hide;
  const slashHomes = spellings([slashHome]);
  const copies = spellings([join(slashHome, "_copies")]);
  const own = copy?.copy ?? (project !== undefined && isUnder([project], copies) ? project : undefined);
  const owned = own === undefined ? [] : spellings([own]);
  const undos = foldersIn(slashHome)
    .map((name) => join(slashHome, name, "undo"))
    .filter((path) => existsSync(path));
  const stores = first ? [...copies, ...spellings(undos)] : [];

  const isUndoStore = (path: string) => slashHomes.some((home) => /^[^/]+\/undo(\/|$)/i.test(relative(home, path)));
  const isInStore = (paths: string[]) =>
    paths.some(isUndoStore) || (isUnder(paths, copies) && !paths.every((path) => isUnder([path], owned)));

  function by(path: string): Entry | undefined {
    if (!first) return undefined;
    const paths = spellings([path]);
    const named = places.find((place) => isUnder(paths, [place.path]));
    return named?.entry ?? (isInStore(paths) ? first : undefined);
  }

  return {
    by,
    own: first ? own : undefined,
    named: [...new Set(places.map(({ path }) => path))],
    stores,
    patterns: first ? slashHomes.map((home) => join(escaped(home), "*", "undo")) : [],
  };
}

export type Hidden = ReturnType<typeof hiddenPlaces>;
