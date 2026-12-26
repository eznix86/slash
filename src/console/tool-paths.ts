import type { AgentProgress } from "~/console/components/agent-progress.ts";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, relative, sep } from "node:path";
import type { ToolCall } from "~/console/components/tool-group.ts";

export function withShortPath(call: ToolCall): ToolCall {
  const { path, machine } = call.args;
  return typeof path === "string" && machine === undefined
    ? { ...call, args: { ...call.args, path: shortPath(path) } }
    : call;
}

export function shortPath(path: string) {
  if (!isAbsolute(path) || path.split(sep).includes("..")) return path;
  const inFolder = below(process.cwd(), path);
  if (inFolder !== undefined) return inFolder || ".";
  const inHome = below(homedir(), path);
  if (inHome !== undefined) return inHome ? `~/${inHome}` : "~";
  return path;
}

function below(root: string, path: string) {
  const realRoot = resolved(root);
  if (realRoot === undefined) return undefined;
  for (let ancestor = path; ; ancestor = dirname(ancestor)) {
    if (resolved(ancestor) === realRoot) return relative(ancestor, path);
    if (ancestor === dirname(ancestor)) return undefined;
  }
}

function resolved(path: string) {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

export function withShortActivity(progress: AgentProgress): AgentProgress {
  if (progress.kind !== "running" || !progress.activity) return progress;
  const target = shortPath(progress.activity.target);
  return { ...progress, activity: { ...progress.activity, target } };
}
