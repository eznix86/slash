import { type Dirent, existsSync, lstatSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const REPOSITORY_DEPTH = 3;
const SOCKET_DEPTH = 2;
const MODULE_DEPTH = 3;

const IN_TEMPORARY = /^(tmux-|ssh-|emacs|nvim|vscode-|kitty|screens$|\.X11-unix$|\.ICE-unix$)/;
const IN_HOME = [".docker/run", ".docker/desktop", ".colima", ".lima", ".orbstack", ".rd"];

const SETTLED_MS = 100;

const listings = new Map<string, { stamp: string; entries: Dirent[] }>();

function entriesOf(folder: string): Dirent[] {
  try {
    const { dev, ino, ctimeMs } = statSync(folder);
    const stamp = `${dev}:${ino}:${ctimeMs}`;
    const known = listings.get(folder);
    if (known?.stamp === stamp) return known.entries;
    const entries = readdirSync(folder, { withFileTypes: true }).filter((entry) => !entry.isFile() || isGit(entry));
    if (Date.now() - ctimeMs > SETTLED_MS) listings.set(folder, { stamp, entries });
    else listings.delete(folder);
    return entries;
  } catch {
    return [];
  }
}

const isGit = ({ name }: Dirent) => name === ".git";

function socketsIn(folder: string, depth: number): string[] {
  return entriesOf(folder).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isSocket()) return [path];
    return entry.isDirectory() && depth > 1 ? socketsIn(path, depth - 1) : [];
  });
}

export function socketPlaces(home: string, temporary: readonly string[], slashTasks: string) {
  const known = temporary.flatMap((folder) =>
    entriesOf(folder)
      .filter(({ name }) => IN_TEMPORARY.test(name))
      .map(({ name }) => join(folder, name)),
  );
  const found = temporary.flatMap((folder) => socketsIn(folder, SOCKET_DEPTH));
  const others = ["/run", slashTasks, ...IN_HOME.map((name) => join(home, name))];
  return [...new Set([...others, ...known, ...found])].filter((path) => lstatSync(path, { throwIfNoEntry: false }));
}

function moduleSettings(folder: string, depth = MODULE_DEPTH): string[] {
  return entriesOf(folder).flatMap((entry) => {
    if (!entry.isDirectory()) return [];
    const path = join(folder, entry.name);
    const isModule = ["HEAD", "config"].some((name) => existsSync(join(path, name)));
    if (!isModule) return depth > 0 ? moduleSettings(path, depth - 1) : [];
    return [join(path, "config"), join(path, "hooks"), ...moduleSettings(join(path, "modules"))];
  });
}

export function gitSettings(folder: string, depth = REPOSITORY_DEPTH): string[] {
  return entriesOf(folder).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (isGit(entry)) {
      if (!entry.isDirectory()) return [path];
      return [join(path, "config"), join(path, "hooks"), ...moduleSettings(join(path, "modules"))];
    }
    const isSearched = entry.isDirectory() && depth > 0 && entry.name !== "node_modules";
    return isSearched ? gitSettings(path, depth - 1) : [];
  });
}
