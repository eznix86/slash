import { lstat, realpath, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { hasCode } from "~/support/files.ts";
import { messageOf } from "~/support/message-of.ts";

const FILE_NAME = "AGENTS.md";
const LIMIT = 100 * 1024;
const PREAMBLE =
  "Later files are more specific and win. They may be written for another program: your tools are the only ones here. " +
  "Where a rule needs a tool, agent, worker or session that you do not have, skip that rule and do the work yourself.";

export function instructionFiles({ homeFile, warn }: { homeFile: string; warn: (message: string) => void }) {
  const warned = new Set<string>();
  function warnOnce(message: string) {
    if (!warned.has(message)) warn(message);
    warned.add(message);
  }

  return async (cwd: string) => {
    const paths = [homeFile, ...(await projectFolders(cwd)).map((folder) => join(folder, FILE_NAME))];
    const read = new Set<string>();
    const files: string[] = [];
    for (const path of paths) {
      try {
        if (!(await isPresent(path))) continue;
        const real = await realpath(path);
        if (read.has(real)) continue;
        read.add(real);
        const text = await readText(real, path, warnOnce);
        if (text.trim()) files.push(`<file path="${path}">\n${text}${text.endsWith("\n") ? "" : "\n"}</file>`);
      } catch (error) {
        warnOnce(`Cannot read ${path}: ${reason(error)}`);
      }
    }
    return files.length === 0 ? undefined : [PREAMBLE, ...files].join("\n\n");
  };
}

async function projectFolders(cwd: string) {
  const folders: string[] = [];
  for (let folder = cwd; ; folder = dirname(folder)) {
    folders.unshift(folder);
    if (await isPresent(join(folder, ".git")).catch(() => false)) return folders;
    if (folder === dirname(folder)) return [cwd];
  }
}

async function isPresent(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (hasCode(error, "ENOENT") || hasCode(error, "ENOTDIR")) return false;
    throw error;
  }
}

async function readText(real: string, path: string, warn: (message: string) => void) {
  if (!(await stat(real)).isFile()) throw new Error("it is not a file");
  let bytes = await Bun.file(real)
    .slice(0, LIMIT + 1)
    .bytes();
  if (bytes.length > LIMIT) {
    bytes = bytes.subarray(0, bytes.lastIndexOf("\n".charCodeAt(0), LIMIT - 1) + 1);
    warn(`${path} is larger than 100 KB. Only the whole lines of its first 100 KB are used`);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("it is not valid UTF-8");
  }
}

function reason(error: unknown) {
  if (hasCode(error, "ENOENT")) return "the link is broken";
  if (hasCode(error, "EACCES") || hasCode(error, "EPERM")) return "permission denied";
  return messageOf(error);
}
