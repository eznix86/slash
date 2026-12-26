import type { ScreenSize } from "~/console/rendering/virtual-screen.ts";
import { isRecord } from "~/support/guards.ts";

export type VisitStep =
  | ({ kind: "enter" } & ScreenSize)
  | ({ kind: "resize" } & ScreenSize)
  | { kind: "watch" }
  | { kind: "type"; keys: string }
  | { kind: "leave" };

export type VisitFrame =
  | { kind: "entered"; name: string; output: string }
  | { kind: "output"; output: string }
  | { kind: "ended"; output: string; how: string }
  | { kind: "closed" }
  | { kind: "left" };

const isSize = ({ columns, rows }: Record<string, unknown>) =>
  [columns, rows].every((one) => Number.isSafeInteger(one) && (one as number) > 0);

export function isVisitStep(value: unknown): value is VisitStep {
  if (!isRecord(value)) return false;
  switch (value.kind) {
    case "enter":
    case "resize":
      return isSize(value);
    case "type":
      return typeof value.keys === "string";
    case "watch":
    case "leave":
      return true;
    default:
      return false;
  }
}

const FRAMES = {
  entered: ({ name, output }) => typeof name === "string" && typeof output === "string",
  output: ({ output }) => typeof output === "string",
  ended: ({ output, how }) => typeof output === "string" && typeof how === "string",
  closed: () => true,
  left: () => true,
} satisfies Record<VisitFrame["kind"], (value: Record<string, unknown>) => boolean>;

export function isVisitFrame(value: unknown): value is VisitFrame {
  if (!isRecord(value) || typeof value.kind !== "string" || !Object.hasOwn(FRAMES, value.kind)) return false;
  return FRAMES[value.kind as VisitFrame["kind"]](value);
}
