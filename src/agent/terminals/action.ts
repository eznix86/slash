import { arr, num, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { KEY_NAMES } from "~/agent/terminals/key-names.ts";
import type { Wait } from "~/agent/terminals/waiting.ts";
import type { ScreenSize } from "~/console/rendering/virtual-screen.ts";

const DEFAULT_SIZE = { columns: 100, rows: 30 };
const COLUMNS = { least: 20, most: 300 };
const ROWS = { least: 5, most: 100 };
const SECONDS = { quiet: 10, until: 30, most: 600 };
const UNTYPABLE = /[^\P{Cc}\t\r\n]/u;

export const parameters = obj({
  action: oneOf(["open", "type", "read", "close"]),
  id: opt(str({ description: "For type, read and close: t1, t2 or t3" })),
  command: opt(str({ description: "For open: the command to run. Omit for the user's shell" })),
  columns: opt(num({ description: `For open: width, ${DEFAULT_SIZE.columns} by default` })),
  rows: opt(num({ description: `For open: height, ${DEFAULT_SIZE.rows} by default` })),
  text: opt(
    str({ description: "For type: the text to type. A line break presses enter. For other control keys use keys" }),
  ),
  keys: opt(arr(str(), { description: `For type: keys pressed after the text, in order: ${KEY_NAMES}` })),
  until: opt(
    str({
      description:
        "For open, type and read: return when this text is on the screen. For type it must appear once more than " +
        "before. What you type is echoed, so choose a text that only the program writes",
    }),
  ),
  timeout: opt(num({ description: `Longest wait in seconds: ${SECONDS.quiet}, or ${SECONDS.until} with until` })),
});

export type TerminalAction =
  | { kind: "open"; command?: string; size: ScreenSize; wait: Wait }
  | { kind: "type"; id: string; lines: string[]; keys: string[]; wait: Wait }
  | { kind: "read"; id: string; wait: Wait }
  | { kind: "close"; id: string };

export type Arguments = {
  action: "open" | "type" | "read" | "close";
  id?: string;
  command?: string;
  columns?: number;
  rows?: number;
  text?: string;
  keys?: string[];
  until?: string;
  timeout?: number;
};

function within(name: string, value: number, { least, most }: { least: number; most: number }) {
  if (!Number.isInteger(value) || value < least || value > most) {
    throw new Error(`${name} must be a whole number from ${least} to ${most}`);
  }
  return value;
}

export function actionIn(args: Arguments): TerminalAction {
  const { action, id, command, text, keys = [], until, timeout } = args;
  const seconds = Math.min(SECONDS.most, Math.max(0, timeout ?? (until ? SECONDS.until : SECONDS.quiet)));
  const wait = { until: until || undefined, milliseconds: seconds * 1000 };
  if (action === "open") {
    const columns = within("columns", args.columns ?? DEFAULT_SIZE.columns, COLUMNS);
    const rows = within("rows", args.rows ?? DEFAULT_SIZE.rows, ROWS);
    return { kind: "open", command: command?.trim() || undefined, size: { columns, rows }, wait };
  }
  if (!id) throw new Error(`${action} needs an id`);
  if (action === "close") return { kind: "close", id };
  if (action === "read") return { kind: "read", id, wait };
  if (!text && keys.length === 0) throw new Error("type needs a text or keys");
  if (text && UNTYPABLE.test(text)) {
    throw new Error("text holds a control character. Only tab and line breaks can be typed: use keys for the others");
  }
  return { kind: "type", id, lines: text ? text.split(/\r\n|\r|\n/) : [], keys, wait };
}
