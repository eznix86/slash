import type { ToolCall } from "~/console/components/tool-group.ts";
import type { Palette } from "~/console/rendering/palette.ts";

export function runDot(calls: readonly ToolCall[], palette: Palette) {
  if (calls.some((call) => call.state === "running")) return palette.accent("●");
  return calls.some((call) => call.state === "failed") ? palette.removed("●") : palette.text("●");
}
