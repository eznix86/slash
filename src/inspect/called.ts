import { readFileSync, statSync } from "node:fs";
import { type Invocation, readInvocations } from "~/agent/risk/invocations.ts";
import { isShellScript, pathOf, scriptInstalls } from "~/inspect/script-command.ts";

export const MOST_CALLED = 10;

const OTHER_CODE = /\.([cm]?[jt]sx?|py|rb|pl|php)$/;
const MOST_READ = 1024 * 1024;

type Called = { files: string[]; missing: string[]; unread: string[] };

function noteCalls(invocation: Invocation, cwd: string, called: Called) {
  const { args, line } = invocation;
  const head = line.at(-args.length - 1);
  const written = line.map((word) => word.text).join(" ");
  if (head?.isDynamic && head.text.includes("/")) called.unread.push(written);
  for (const found of scriptInstalls(invocation, cwd)) {
    if (found.kind === "script" && found.from.kind === "file") called.files.push(found.from.path);
    if (found.kind !== "refused") continue;
    called.unread.push(written);
    called.missing.push(pathOf(found.name, cwd));
  }
}

export function calledScripts(path: string, cwd: string): Called {
  const called: Called = { files: [], missing: [], unread: [] };
  const found = statSync(path, { throwIfNoEntry: false });
  if (!found?.isFile() || found.size > MOST_READ) return called;
  if (OTHER_CODE.test(path) && !isShellScript(path)) return called;
  for (const invocation of readInvocations(readFileSync(path, "utf8"), cwd).invocations) {
    noteCalls(invocation, invocation.cwd ?? cwd, called);
  }
  const files = [...new Set(called.files)].filter((one) => one !== path);
  return { files, missing: called.missing, unread: [...new Set(called.unread)] };
}
