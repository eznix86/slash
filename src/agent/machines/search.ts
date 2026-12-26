import { posix } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import { found, LONGEST_LINE, MOST_MATCHES } from "~/agent/subagents/explore-tools.ts";
import type { RemoteExecutionEnv } from "~/agent/machines/remote-env.ts";
import { shellQuoted } from "~/support/shell-quoted.ts";

const MOST_BYTES = 4 * 1024 * 1024;
const SEARCH_SECONDS = 30;
const MOST_COMPLAINTS = 3;
const SKIPPED = "\\( -name .git -o -name node_modules \\) -prune";

type Search = { machine?: string; pattern?: string; path?: string; glob?: string };

async function outputOf(env: RemoteExecutionEnv, script: string, context: Context) {
  let output = "";
  const run = `${script} | head -c ${MOST_BYTES + 1}`;
  const result = await env.exec(
    ["/bin/sh", "-c", run],
    { timeout: SEARCH_SECONDS, onOutput: (text) => (output += text) },
    context,
  );
  if (!result.ok) {
    if (result.error.code !== "timeout") throw result.error;
    throw new Error(`The search on ${env.name} took more than ${SEARCH_SECONDS} seconds: search a smaller folder`);
  }
  const lines = output.split("\n");
  const isCut = Buffer.byteLength(output) > MOST_BYTES;
  if (isCut) lines.pop();
  const incomplete = `[Incomplete: ${env.name} gave more than 4 MB. Search a smaller folder.]`;
  return { lines: lines.filter(Boolean), notes: isCut ? [incomplete] : [] };
}

async function outputBelow(env: RemoteExecutionEnv, folder: string, script: string, context: Context) {
  const entered = `{ cd -- ${shellQuoted(folder)} 2>/dev/null && echo entered && { ${script}; }; }`;
  const { lines, notes } = await outputOf(env, entered, context);
  if (lines[0] !== "entered") throw new Error(`Cannot enter ${folder} on ${env.name}`);
  return { lines: lines.slice(1), notes };
}

async function isFolderAt(env: RemoteExecutionEnv, path: string, context: Context): Promise<boolean> {
  const info = await env.fileInfo(path, context);
  if (!info.ok) throw info.error;
  if (info.value.kind !== "symlink") return info.value.kind === "directory";
  const target = await env.canonicalPath(path, context);
  if (!target.ok) throw target.error;
  return isFolderAt(env, target.value, context);
}

async function startOf(env: RemoteExecutionEnv, { path = "." }: Search, context: Context) {
  const start = await env.absolutePath(path);
  if (!start.ok) throw start.error;
  return { start: start.value, isFolder: await isFolderAt(env, start.value, context) };
}

function matcherOf(glob: string | undefined, start: string) {
  if (glob === undefined) return () => true;
  const matcher = new Bun.Glob(glob.includes("/") ? glob : `**/${glob}`);
  return (file: string) => matcher.match(posix.relative(start, file));
}

async function find(env: RemoteExecutionEnv, search: Search, context: Context) {
  const { start, isFolder } = await startOf(env, search, context);
  if (!isFolder) return found([posix.relative(env.cwd, start)]);
  const { lines, notes } = await outputBelow(env, start, `find . ${SKIPPED} -o -type f -print`, context);
  const matches = matcherOf(search.glob, start);
  const files = lines
    .filter((line) => line.startsWith("./"))
    .map((line) => posix.join(start, line))
    .filter(matches)
    .sort();
  const complaints = lines.filter((line) => !line.startsWith("./")).slice(0, MOST_COMPLAINTS);
  return found([...files.map((file) => posix.relative(env.cwd, file)), ...complaints], notes);
}

async function grep(env: RemoteExecutionEnv, search: Search, context: Context) {
  const { start, isFolder } = await startOf(env, search, context);
  const pattern = shellQuoted(search.pattern ?? "");
  const check = `printf '' | grep -E -e ${pattern} >/dev/null 2>&1; [ $? -lt 2 ] || { echo invalid; exit; }`;
  const matching = `grep -nIHE -e ${pattern} --`;
  const { lines, notes } = isFolder
    ? await outputBelow(env, start, `${check}; find . ${SKIPPED} -o -type f -exec ${matching} {} +`, context)
    : await outputOf(env, `{ ${check}; ${matching} ${shellQuoted(start)}; }`, context);
  if (lines[0] === "invalid") throw new Error(`Not a POSIX extended regular expression: ${search.pattern}`);
  const matches = matcherOf(isFolder ? search.glob : undefined, start);
  const shown: string[] = [];
  const complaints: string[] = [];
  for (const line of lines) {
    const [, file, number, text] = /^(.*?):(\d+):([\s\S]*)$/.exec(line) ?? [];
    if (file === undefined) complaints.push(line);
    else {
      const full = posix.resolve(start, file);
      if (matches(full)) shown.push(`${posix.relative(env.cwd, full)}:${number}:${text!.slice(0, LONGEST_LINE)}`);
    }
  }
  return found([...shown.slice(0, MOST_MATCHES + 1), ...complaints.slice(0, MOST_COMPLAINTS)], notes);
}

export const MACHINE_SEARCHES = { find, grep };
