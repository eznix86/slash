import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import { readInvocations } from "~/agent/risk/invocations.ts";
import { userGit } from "~/jobs/user-git.ts";
import type { Hidden } from "~/sandbox/hidden.ts";
import { realest } from "~/sandbox/rule-files.ts";
import { isWithin } from "~/support/within.ts";
import { listed } from "~/undo/repository.ts";

const RECORDING = new Set(["commit", "add", "stash"]);
const VALUED = new Set(["-c", "--git-dir", "--work-tree", "--namespace"]);

function gitCall(args: readonly string[], cwd: string) {
  let folder = cwd;
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!;
    if (word === "-C") folder = resolve(folder, args[++at] ?? ".");
    else if (VALUED.has(word)) at++;
    else if (!word.startsWith("-")) return { verb: word, folder };
  }
  return undefined;
}

async function trackedPlace(folder: string, hidden: Hidden) {
  if (!existsSync(folder)) return undefined;
  const top = await userGit(folder, ["rev-parse", "--show-toplevel"]);
  if (top.code !== 0) return undefined;
  const root = realest(top.output);
  for (const path of hidden.named) {
    const place = realest(path);
    if (!isWithin(place, root) && !isWithin(root, place)) continue;
    const inside = isWithin(root, place) ? "." : relative(root, place) || ".";
    const found = await userGit(root, ["--literal-pathspecs", "ls-files", "-z", "-t", "--", inside]);
    if (listed(found.output).some((line) => !line.startsWith("S "))) return hidden.by(path);
  }
  return undefined;
}

export async function recordsHidden(line: string, cwd: string, hidden: Hidden) {
  if (hidden.named.length === 0) return undefined;
  for (const invocation of readInvocations(line, cwd).invocations) {
    if (invocation.program !== "git" || invocation.isRemote) continue;
    const args = invocation.args.map(({ text }) => text);
    const call = gitCall(args, invocation.cwd ?? cwd);
    if (!call || !RECORDING.has(call.verb)) continue;
    const by = await trackedPlace(call.folder, hidden);
    if (by) return { verb: call.verb, by };
  }
  return undefined;
}
