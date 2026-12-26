import { readdir } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import { defineExtension, defineTool, type ToolExecutionApi } from "@earendil-works/pi-durable";
import { createReadTool } from "@earendil-works/pi-durable/tools";
import { obj, opt, str } from "@earendil-works/pi-schema";
import { createLineMatcher } from "~/agent/subagents/line-matcher.ts";
import { type Ignores, ignoresAbove } from "~/agent/subagents/search-ignores.ts";

export const MOST_MATCHES = 200;
export const LONGEST_LINE = 300;
const LONGEST_SEARCHED_LINE = 2000;
const LARGEST_FILE = 1024 * 1024;
const BINARY_PROBE = 8000;
const SEARCH_MS = 10_000;
const SKIPPED_FOLDERS = new Set([".git", "node_modules"]);

async function* filesBelow(folder: string, above: Ignores, context: Context): AsyncGenerator<string> {
  context.abortSignal?.throwIfAborted();
  const ignores = await above.inside(folder);
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const path = join(folder, entry.name);
    if (ignores.has(path, entry.isDirectory())) continue;
    if (entry.isFile()) yield path;
    else if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name)) yield* filesBelow(path, ignores, context);
  }
}

type Search = { path?: string; glob?: string };

type Searched = { file: string; shown: string };

async function* searched(
  { path = ".", glob }: Search,
  api: ToolExecutionApi,
  context: Context,
): AsyncGenerator<Searched> {
  const cwd = (await api.agent(context)).cwd ?? process.cwd();
  const start = resolve(cwd, path);
  const matcher = glob === undefined ? undefined : new Bun.Glob(glob.includes("/") ? glob : `**/${glob}`);
  const stats = await Bun.file(start).stat();
  if (!stats.isDirectory()) {
    yield { file: start, shown: relative(cwd, start) };
    return;
  }
  for await (const file of filesBelow(start, await ignoresAbove(start), context)) {
    if (matcher && !matcher.match(relative(start, file))) continue;
    yield { file, shown: relative(cwd, file) };
  }
}

export function found(matches: string[], notes: string[] = []) {
  const more = matches.length > MOST_MATCHES ? [`[Only the first ${MOST_MATCHES} are shown: search for less]`] : [];
  const text = [...matches.slice(0, MOST_MATCHES), ...more, ...notes].join("\n");
  return { output: [{ type: "text" as const, text: text || "No matches" }] };
}

const find = defineTool({
  name: "find",
  description:
    "List the files whose path matches a glob, such as *.ts or src/**/*.test.ts. Skips .git, node_modules and what .gitignore ignores.",
  parameters: obj({
    glob: str({ description: "Glob. Without a slash it matches file names in every folder" }),
    path: opt(str({ description: "Folder to search in. Default: the current folder" })),
  }),
  replay: "safe",
  async execute(args, api, context) {
    const matches: string[] = [];
    for await (const { shown } of searched(args, api, context)) {
      if (matches.push(shown) > MOST_MATCHES) break;
    }
    return found(matches);
  },
});

const grep = defineTool({
  name: "grep",
  description:
    "Search the contents of files for a JavaScript regular expression. Gives path:line:text. " +
    "Skips .git, node_modules, what .gitignore ignores, binary files and files over 1 MB.",
  parameters: obj({
    pattern: str({ description: "Regular expression" }),
    path: opt(str({ description: "File or folder to search in. Default: the current folder" })),
    glob: opt(str({ description: "Only files matching this glob, such as *.ts" })),
  }),
  replay: "safe",
  async execute(args, api, context) {
    using matcher = createLineMatcher(args.pattern, { milliseconds: SEARCH_MS, signal: context.abortSignal });
    const matches: string[] = [];
    for await (const { file, shown } of searched(args, api, context)) {
      const content = Bun.file(file);
      if (content.size > LARGEST_FILE) continue;
      const text = await content.text().catch(() => "");
      if (text.slice(0, BINARY_PROBE).includes("\0")) continue;
      const lines = text.split("\n");
      const wanted = { most: MOST_MATCHES - matches.length, searched: LONGEST_SEARCHED_LINE };
      for (const index of await matcher.matching(text, wanted)) {
        matches.push(`${shown}:${index + 1}:${lines[index]!.slice(0, LONGEST_LINE)}`);
      }
      if (matches.length > MOST_MATCHES) break;
    }
    return found(matches);
  },
});

export const exploreSearchTools = { find, grep };

export const ExploreTools = defineExtension({ name: "explore-tools", tools: [createReadTool(), find, grep] });
