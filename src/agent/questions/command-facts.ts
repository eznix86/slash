import { resolve } from "node:path";
import { projectTexts } from "~/agent/questions/project-text.ts";
import { type Invocation, readInvocations } from "~/agent/risk/invocations.ts";
import { areBroughtBack, followed, type Folders, isTemporary, matched, placesOf } from "~/agent/risk/place.ts";
import { stops } from "~/agent/risk/stops.ts";
import { isWithin } from "~/support/within.ts";

const MOST_PATHS = 12;
const LONGEST_SCRIPT = 300;

const STOPPING = new Set(["kill", "docker", "podman"]);
const TEMPORARY_FOLDERS = new Set(["/tmp", "/private/tmp", "/var/tmp"].map((path) => resolve(path)));

export type CommandFacts = {
  files?: Record<string, string>;
  scripts?: Record<string, string>;
  stopsOnlyWhatThisConversationStarted?: true;
};

const namesAPath = (text: string) => /^(~|\.{1,2}(\/|$))|\//.test(text) && !text.includes("://");

type Named = { word: string; path: string };

const climbsOut = (word: string) => /^\.\.(\/|$)/.test(word);

function placeOf({ word, path }: Named, { cwd }: Folders) {
  if (isWithin(path, followed(cwd))) return "inside the project";
  const isScratch = isTemporary(path) || TEMPORARY_FOLDERS.has(path);
  return isScratch && !climbsOut(word) ? "temporary folder" : "outside the project";
}

async function stateOf(named: Named, folders: Folders) {
  const found = matched(named.path);
  const where = placeOf(named, folders);
  if (found.length === 0) return `${where}, does not exist yet`;
  const isSibling = where === "outside the project" && climbsOut(named.word);
  const isKept = isSibling ? found.every((path) => folders.made.has(path)) : await areBroughtBack(found, folders);
  return `${where}, ${isKept ? "can be brought back or built again" : "cannot be brought back once lost"}`;
}

function namedPaths(invocation: Invocation) {
  const written = new Set(invocation.outputs.map((word) => word.text));
  const words = [...invocation.args, ...invocation.outputs].filter((word) => !word.text.startsWith("-"));
  return words.flatMap((word) =>
    placesOf([word], invocation)
      .filter(({ path }) => written.has(word.text) || namesAPath(word.text) || matched(path).length > 0)
      .map(({ path }) => ({ word: word.text, path })),
  );
}

async function filesIn(invocations: Invocation[], folders: Folders) {
  const named = invocations.filter((invocation) => !invocation.isRemote).flatMap(namedPaths);
  const files: Record<string, string> = {};
  for (const one of named.slice(0, MOST_PATHS)) files[one.word] = await stateOf(one, folders);
  return files;
}

function cut(text: string) {
  const more = text.length - LONGEST_SCRIPT;
  return more > 0 ? `${text.slice(0, LONGEST_SCRIPT)} … (cut: ${more} more characters are not shown)` : text;
}

export async function commandFacts(command: string, folders: Folders): Promise<CommandFacts> {
  const { invocations } = readInvocations(command, folders.cwd);
  const files = await filesIn(invocations, folders);
  const scripts = projectTexts(invocations).flatMap((found) =>
    found.kind !== "unreadable" && found.shown ? [[found.shown.name, cut(found.shown.text)] as const] : [],
  );
  const stoppers = invocations.filter((invocation) => STOPPING.has(invocation.program));
  const stopsOwn =
    stoppers.length > 0 &&
    stoppers.some(
      ({ program, args }) => program === "kill" || args.some((word) => /^(stop|kill|rm)$/.test(word.text)),
    ) &&
    !stoppers.some((invocation) => stops(invocation, folders));
  return {
    ...(Object.keys(files).length > 0 ? { files } : {}),
    ...(scripts.length > 0 ? { scripts: Object.fromEntries(scripts) } : {}),
    ...(stopsOwn ? { stopsOnlyWhatThisConversationStarted: true as const } : {}),
  };
}
