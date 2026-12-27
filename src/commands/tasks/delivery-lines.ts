import { existsSync } from "node:fs";
import { homeDirectory, underHome } from "~/config/home.ts";
import { clean } from "~/console/rendering/clean.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import { copyDirectory } from "~/jobs/copies.ts";
import type { Delivered, Delivery } from "~/jobs/delivery.ts";
import type { TaskRecord } from "~/tasks/record.ts";
import type { TaskState } from "~/tasks/state.ts";

const MOST_FILES = 5;

const named = (path: string) => flatten(clean(path));

function listed(files: string[], separator: string) {
  const shown = files.slice(0, MOST_FILES);
  const more = files.length - shown.length;
  return [...shown, ...(more > 0 ? [`and ${more} more`] : [])].join(separator);
}

const counted = ({ path, added, removed }: Delivered) =>
  [named(path), added ? `+${added}` : "", removed ? `-${removed}` : ""].filter(Boolean).join(" ");

export function deliveryLines({ folder, changed, conflicts, left, branches, tags, copy, note }: Delivery) {
  const where = underHome(folder);
  const kept = copy === undefined ? "" : underHome(copy);
  const lines: string[] = [];
  if (changed.length > 0) lines.push(`changed  ${listed(changed.map(counted), " · ")} · in ${where}`);
  if (conflicts.length > 0) {
    const stays = conflicts.length === 1 ? "your version stays" : "your versions stay";
    lines.push(`conflict  ${listed(conflicts.map(named), ", ")}, ${stays} · the job's version is in ${kept}`);
  }
  if (left.length > 0) lines.push(`left  ${listed(left.map(named), ", ")}, not taken over · in ${kept}`);
  if (branches !== undefined) {
    const word = branches.length === 1 ? "branch" : "branches";
    lines.push(`commits  on ${word} ${listed(branches.map(named), ", ")} in ${where}`);
  }
  if (tags !== undefined) lines.push(`tags  ${listed(tags.map(named), ", ")} in ${where}`);
  if (note !== undefined) lines.push(named(note));
  if (copy !== undefined && conflicts.length === 0 && left.length === 0) lines.push(`changes are in ${kept}`);
  return lines;
}

export function leftCopy({ copy, delivery }: TaskRecord, state: TaskState) {
  if (copy === undefined || state.kind !== "interrupted" || delivery?.copy !== undefined) return [];
  const directory = copyDirectory(homeDirectory(), copy);
  return existsSync(directory) ? [`the copy is in ${underHome(directory)}`] : [];
}
