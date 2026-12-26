import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { flatten } from "~/console/rendering/one-line.ts";

const LONGEST_NAME = 40;

export function shortModelName(id: string) {
  const own = id.split("/").at(-1)!;
  return cut(flatten(clean(own.replace(/^claude-/, ""))), LONGEST_NAME);
}
