import { compactCount, dollars, formatCost } from "~/console/measurements.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { shortModelName } from "~/console/rendering/model-name.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { shortPath } from "~/console/tool-paths.ts";
import type { CacheMisses, Cause, Miss } from "~/agent/usage/cache-misses.ts";
import { type ContextParts, type Item, PART_NAMES } from "~/agent/usage/context-parts.ts";
import type { spend } from "~/agent/usage/spend.ts";

export type Usage = {
  context: ContextParts;
  contextWindow?: number;
  misses: CacheMisses;
  cost: ReturnType<typeof spend>;
};

type Style = { columns: number; palette: Palette };

export function usagePage({ context, contextWindow, misses, cost }: Usage, style: Style) {
  const sections = [
    contextSection(context, contextWindow, style),
    largestSection(context.largest, style),
    missSection(misses, style),
    costSection(cost, style),
  ];
  return sections.flatMap((lines) => (lines.length > 0 ? [lines.join("\n")] : [])).join("\n\n");
}

function contextSection({ total, isMeasured, parts }: ContextParts, window: number | undefined, { palette }: Style) {
  const size = window ? `${compactCount(total)} of ${compactCount(window)}` : compactCount(total);
  const note = isMeasured ? "parts estimated" : "estimated, not measured yet";
  const widest = Math.max(0, ...parts.map(({ part }) => PART_NAMES[part].length));
  const rows = parts.map(({ part, tokens }) => {
    const share = `${Math.round((tokens / total) * 100)}%`;
    const name = PART_NAMES[part].padEnd(widest);
    return `  ${name}  ${compactCount(tokens).padStart(5)}  ${palette.dim(share.padStart(3))}`;
  });
  return [`${palette.strong(`Context · ${size}`)} ${palette.dim(`· ${note}`)}`, ...rows];
}

function largestSection(items: ContextParts["largest"], { columns, palette }: Style) {
  if (items.length === 0) return [];
  const room = Math.max(8, columns - 10);
  const names = items.map((item) => cut(clean(nameOf(item)), room));
  const widest = Math.max(...names.map((name) => Bun.stringWidth(name)));
  const rows = items.map(({ tokens }, index) => {
    const name = names[index]!;
    return `  ${name}${" ".repeat(widest - Bun.stringWidth(name))}  ${compactCount(tokens).padStart(5)}`;
  });
  return [palette.strong("Largest items"), ...rows];
}

function nameOf(item: Item) {
  switch (item.kind) {
    case "call":
      return callName(item.name, item.args);
    case "yours":
      return `you: ${item.text}`;
    case "answer":
      return `answer: ${item.text}`;
    case "note":
      return `note: ${item.text}`;
    case "summary":
      return "summary of earlier messages";
    default:
      return item satisfies never;
  }
}

function callName(name: string, { command, path, query, url }: Record<string, unknown>) {
  if (typeof command === "string") return command;
  if (typeof path === "string") return `${name} ${shortPath(path)}`;
  const target = [query, url].find((value) => typeof value === "string");
  return target === undefined ? name : `${name} ${target}`;
}

function missSection(misses: CacheMisses, style: Style) {
  const title = style.palette.strong("Cache misses");
  switch (misses.kind) {
    case "unreported":
      return [title, "  this provider reports no cache use"];
    case "listed": {
      if (misses.shown.length === 0) return [title, "  none"];
      const rows = misses.shown.map((miss) => missLine(miss, style));
      const more = misses.more > 0 ? [style.palette.dim(`  and ${misses.more} more`)] : [];
      return [title, ...rows, ...more];
    }
    default:
      return misses satisfies never;
  }
}

function missLine({ lost, cost, causes }: Miss, { columns, palette }: Style) {
  const price = cost === undefined ? "" : (formatCost(cost) ?? "<$0.01");
  const head = `  ${compactCount(lost).padStart(4)} read again  ${price.padStart(6)}   `;
  const why = causes.length === 0 ? "cause not known" : causes.map(causeText).join(", ");
  return `${head}${palette.dim(cut(why, Math.max(8, columns - head.length)))}`;
}

function causeText(cause: Cause) {
  switch (cause.kind) {
    case "model":
      return `model changed: ${shortModelName(cause.from)} → ${shortModelName(cause.to)}`;
    case "instructions":
      return "instructions changed";
    case "tools":
      return "tools changed";
    case "compacted":
      return "compacted";
    case "pause":
      return `no request for ${pauseTime(cause.milliseconds)}`;
    default:
      return cause satisfies never;
  }
}

function pauseTime(milliseconds: number) {
  const minutes = Math.round(milliseconds / 60_000);
  if (minutes < 1) return `${Math.round(milliseconds / 1000)}s`;
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function costSection({ total, rows }: Usage["cost"], { columns, palette }: Style) {
  if (rows.length === 0) return [];
  const room = Math.max(8, columns - 14);
  const names = rows.map(({ kind, name }) => cut(clean(kind === "tool" ? `${name} (tool)` : name), room));
  const widest = Math.max(...names.map((name) => Bun.stringWidth(name)));
  const lines = rows.map((row, index) => {
    const name = names[index]!;
    return `  ${name}${" ".repeat(widest - Bun.stringWidth(name))}  ${dollars(row.dollars).padStart(8)}`;
  });
  return [palette.strong(`Cost · ${dollars(total)}`), ...lines];
}
