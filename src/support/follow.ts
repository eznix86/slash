import { existsSync, lstatSync, readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const LINKS_FOLLOWED = 40;

type Given = { keeps?: (path: string) => boolean; stops?: (path: string) => boolean; links?: number };

const never = () => false;

const linkAt = (path: string) => {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : undefined;
  } catch {
    return undefined;
  }
};

export function follow(path: string, given: Given = {}): string {
  const { keeps = never, stops = never, links = 0 } = given;
  if (keeps(path)) return path;
  const parent = dirname(path);
  if (parent === path) return path;
  const placed = join(follow(parent, given), basename(path));
  if (keeps(placed) || stops(placed)) return placed;
  const link = linkAt(placed);
  if (link === undefined || links >= LINKS_FOLLOWED) return existsSync(placed) ? realpathSync.native(placed) : placed;
  return follow(resolve(dirname(placed), link), { keeps, stops, links: links + 1 });
}
