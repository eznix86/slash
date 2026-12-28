import { basename, resolve } from "node:path";
import { isInside, type Rules } from "~/sandbox/rules.ts";
import type { Access } from "~/sandbox/types.ts";

const SEEN = /deny\(\d+\) file-(write|read)[\w-]* (\/.*)$/;
const REFUSED = /read-only file system|permission denied|operation not permitted/i;
const NO_WRITE = /read-only file system|operation not permitted/i;
const MAKING_A_FOLDER = /mkdir|create directory/i;
const QUOTED = /'([^']+)'|"([^"]+)"/g;
const BEFORE = /([^\s:'"]+): (?:read-only file system|permission denied|operation not permitted|no such file)/i;
const UNSEEN = /read-only file system|permission denied|operation not permitted|no such file/i;

export type Blocked = { path: string; access: Access; isFolder?: boolean; unchecked?: true };

type Seen = { violations: readonly string[]; output: string; cwd: string; rules: Rules };

function named(line: string) {
  const quoted = [...line.matchAll(QUOTED)].map((match) => match[1] ?? match[2]!);
  if (quoted.length > 0) return quoted;
  const before = BEFORE.exec(line)?.[1];
  return before === undefined ? [] : [before];
}

function fromViolations(violations: readonly string[], output: string): Blocked[] {
  return violations.flatMap((line) => {
    const [, access, path] = SEEN.exec(line) ?? [];
    if (!access || !path) return [];
    if (access === "read" && !output.includes(basename(path))) return [];
    return [{ path, access: access as Access }];
  });
}

function fromLine(line: string, cwd: string, rules: Rules): Blocked[] {
  return named(line).flatMap((name): Blocked[] => {
    const path = resolve(cwd, name);
    if (isInside(path, rules.secret) && !isInside(path, rules.open)) return [{ path, access: "read" }];
    if (!NO_WRITE.test(line)) return [];
    return [{ path, access: "write", ...(MAKING_A_FOLDER.test(line) && { isFolder: true }) }];
  });
}

const fromOutput = (output: string, cwd: string, rules: Rules) =>
  output
    .split("\n")
    .filter((line) => REFUSED.test(line))
    .flatMap((line) => fromLine(line, cwd, rules));

export function hiddenFiles({ violations, output, cwd, rules }: Seen) {
  const found =
    violations.length > 0
      ? fromViolations(violations, output)
      : output
          .split("\n")
          .filter((line) => UNSEEN.test(line))
          .flatMap((line) => named(line).map((name): Blocked => ({ path: resolve(cwd, name), access: "read" })));
  return found.flatMap((file) => {
    const by = rules.hidden.by(file.path);
    return by ? [{ ...file, by }] : [];
  });
}

export function blockedFiles({ violations, output, cwd, rules }: Seen): Blocked[] {
  const found =
    violations.length > 0
      ? fromViolations(violations, output)
      : fromOutput(output, cwd, rules).map((file): Blocked => ({ ...file, unchecked: true }));
  const isOurs = ({ path, access }: Blocked) =>
    access === "read"
      ? isInside(path, rules.secret) && !isInside(path, rules.open)
      : !isInside(path, rules.writable) && !path.startsWith("/dev/");
  const seen = new Set<string>();
  return found.filter((file) => {
    if (seen.has(file.path) || !isOurs(file) || !rules.canAllow(file.path, file.access)) return false;
    seen.add(file.path);
    return true;
  });
}
