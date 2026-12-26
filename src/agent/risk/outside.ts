import { dirname } from "node:path";
import type { Invocation } from "~/agent/risk/invocations.ts";
import { followed, type Folders, isFreeRemotely, isInside, placesOf, startsAtLostFolder } from "~/agent/risk/place.ts";
import { has, texts } from "~/agent/risk/words.ts";
import { writtenTo } from "~/agent/risk/written.ts";
import { underHome } from "~/config/home.ts";

export function globally({ program, args }: Invocation) {
  const words = texts(args);
  if (["npm", "pnpm", "yarn", "bun"].includes(program)) {
    const isGlobal = has(args, "-g", "--global") || words[0] === "global";
    const changes = /^(install|i|add|remove|uninstall|rm|update|upgrade|global|link)$/;
    return isGlobal && words.some((word) => changes.test(word));
  }
  return program === "brew" && /^(install|uninstall|remove|upgrade|reinstall)$/.test(words[0] ?? "");
}

export function foldersOutside(invocation: Invocation, folders: Folders) {
  if (invocation.isRemote) return [];
  const found = placesOf(writtenTo(invocation), invocation).flatMap((target) =>
    isInside(followed(target.path), folders) ? [] : [underHome(dirname(followed(target.path)))],
  );
  return [...new Set(found)];
}

const writesRemotely = (invocation: Invocation) =>
  invocation.isRemote && writtenTo(invocation).some((word) => !isFreeRemotely(word, invocation));

const writesToALostFolder = (invocation: Invocation) =>
  writtenTo(invocation).some((word) => startsAtLostFolder(word, invocation.variables));

export const outside = (invocation: Invocation, folders: Folders) =>
  foldersOutside(invocation, folders).length > 0 ||
  writesRemotely(invocation) ||
  writesToALostFolder(invocation) ||
  globally(invocation);
