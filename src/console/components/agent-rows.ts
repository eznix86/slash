import type { AgentActivity, AgentProgress } from "~/console/components/agent-progress.ts";
import { outputRows } from "~/console/components/command-details.ts";
import { outputLines } from "~/console/components/command-output.ts";
import { runDot } from "~/console/components/run-dot.ts";
import type { ToolCall } from "~/console/components/tool-group.ts";
import { toolNamed, wordsOf } from "~/console/components/tool-words.ts";
import { wholeSeconds } from "~/console/measurements.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { counted } from "~/support/counted.ts";

const SHORTEST_MIDDLE = 8;

export const agentTitle = ({ args }: ToolCall) => String(args.title ?? args.task ?? "agent");

export function agentTail(progress: AgentProgress | undefined) {
  if (!progress) return [];
  switch (progress.kind) {
    case "waiting":
      return ["waiting"];
    case "background":
      return ["in the background"];
    case "running":
      return [wholeSeconds((Date.now() - progress.startedAt) / 1000)];
    case "ended":
      return [counted(progress.steps, "step"), wholeSeconds(progress.seconds)];
  }
}

function doing(progress: AgentProgress | undefined, room: number) {
  if (progress?.kind !== "running") return undefined;
  if (!progress.activity) return cut("Thinking", room);
  const by = progress.activity.by ? ` · ${progress.activity.by}` : "";
  const words = activityWords({ ...progress.activity, by: undefined });
  return by.length < room ? `${cut(words, room - by.length)}${by}` : cut(words, room);
}

export function activityWords({ tool, target, isDone, by, inspecting }: AgentActivity) {
  if (inspecting !== undefined) return inspecting;
  const call = { name: tool, args: { query: target }, subject: by };
  const named = by === undefined ? toolNamed(tool) : wordsOf(call);
  const [running, done] = named.verbs;
  const { shown = (words: string) => words } = toolNamed(tool);
  return `${isDone ? done : running} ${shown(target) || tool}${by === undefined ? "" : ` · ${by}`}`;
}

const isDetached = ({ progress }: ToolCall) => progress?.kind === "background";

function markOf(call: ToolCall, palette: Palette) {
  switch (call.state) {
    case "running":
      return call.progress?.kind === "waiting" ? palette.dim("·") : palette.text("›");
    case "done":
      return palette.dim(isDetached(call) ? "·" : "✓");
    case "failed":
      return palette.text("✗");
    case "stopped":
      return palette.text("stopped ·");
  }
}

function agentRow(call: ToolCall, columns: number, palette: Palette) {
  const mark = markOf(call, palette);
  const failure = call.state === "failed" ? [call.reason ?? "it failed"] : undefined;
  const isTimed = call.state === "running" || call.state === "done";
  const tail = (isTimed ? agentTail(call.progress) : []).map((part) => ` · ${part}`).join("");
  const room = columns - 3 - Bun.stringWidth(mark) - Bun.stringWidth(tail);
  const title = cut(agentTitle(call), room);
  const left = room - Bun.stringWidth(title) - 3;
  const reason = failure && cut(failure[0]!, left);
  const middle = reason ?? (call.state === "running" ? doing(call.progress, left) : undefined);
  const shown = middle !== undefined && left >= SHORTEST_MIDDLE ? ` · ${middle}` : "";
  return `${mark} ${palette.muted(title)}${palette.dim(shown + tail)}`;
}

export function hasReport(call: ToolCall) {
  return call.state === "done" && call.output !== undefined && outputLines(call.output).length > 0;
}

function header(calls: ToolCall[], palette: Palette) {
  const counted = (state: ToolCall["state"]) => calls.filter((call) => call.state === state).length;
  const [running, failed, stopped] = [counted("running"), counted("failed"), counted("stopped")];
  const detached = calls.filter(isDetached).length;
  const done = calls.length - running - stopped - detached;
  const isProgress = running > 0 || (stopped === 0 && detached === 0);
  const parts = isProgress
    ? [`${calls.length - running} of ${calls.length} done`]
    : [
        done > 0 && `${done} done`,
        stopped > 0 && `${stopped} stopped`,
        detached > 0 && `${detached} in the background`,
      ];
  const all = [...parts, failed > 0 && `${failed} failed`].filter(Boolean).join(" · ");
  return `${runDot(calls, palette)} ${palette.text("Agents")}${palette.dim(` · ${all}`)}`;
}

export function layoutAgents(calls: ToolCall[], columns: number, palette: Palette, { isShown }: { isShown: boolean }) {
  if (calls.length === 0) return [];
  const sections = calls.map((call, index) => {
    const isLast = index === calls.length - 1;
    const row = `${palette.dim(isLast ? "└ " : "├ ")}${agentRow(call, columns - 2, palette)}`;
    const report =
      isShown && hasReport(call)
        ? outputRows({ output: call.output, trunk: isLast ? "  " : "│ " }, columns, palette)
        : [];
    return { call, lines: [row, ...report] };
  });
  return [{ call: undefined, lines: [header(calls, palette)] }, ...sections];
}
