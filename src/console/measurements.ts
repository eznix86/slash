import { shortModelName } from "~/console/rendering/model-name.ts";
import { twoDigits } from "~/support/two-digits.ts";
import type { ChangedFiles } from "~/undo/changed-files.ts";

export type ConversationFigures = {
  tokens?: number;
  contextWindow?: number;
  cacheShare?: number;
  cost?: number;
  measured?: Measurements;
  changed?: ChangedFiles;
  blocked?: number;
  blockedInAll?: number;
  notRun?: number;
  notRunInAll?: number;
};

export type ClosingFigures = ConversationFigures & { model?: string };

export type TimedBy = "screen" | "host";

const DOLLARS = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatMeasurements(measured: Measurements, figures: ClosingFigures = {}) {
  const { seconds, peakBytes, cpuSeconds } = measured;
  const percent = seconds > 0 ? Math.round((cpuSeconds / seconds) * 100) : 0;
  const process = [formatDuration(seconds), `${Math.round(peakBytes / 1024 / 1024)} MB`, `${percent}% CPU`];
  const model = figures.model && shortModelName(figures.model);
  return [...process, model, formatTokens(figures), formatCacheHit(figures.cacheShare), formatCost(figures.cost)]
    .filter((part) => part !== undefined)
    .join(" · ");
}

export function formatTokens({ tokens, contextWindow }: ConversationFigures) {
  if (!tokens) return undefined;
  return contextWindow ? `${compactCount(tokens)}/${compactCount(contextWindow)}` : compactCount(tokens);
}

export function compactCount(count: number) {
  if (count < 1000) return String(count);
  const thousands = Math.round(count / 1000);
  return thousands < 1000 ? `${thousands}K` : `${Math.round(count / 100_000) / 10}M`;
}

function formatCacheHit(share: number | undefined) {
  if (share === undefined) return undefined;
  const percent = share >= 1 ? 100 : Math.min(99, Math.round(share * 100));
  return percent >= 1 ? `CH ${percent}%` : undefined;
}

export function formatCost(cost: number | undefined) {
  const cents = Math.round((cost ?? 0) * 100);
  return cents >= 1 ? `$${DOLLARS.format(cents / 100)}` : undefined;
}

export const dollars = (amount: number) => formatCost(amount) ?? "$0.00";

export function formatDuration(seconds: number) {
  const milliseconds = Math.round(seconds * 1000);
  if (milliseconds < 1000) return `${milliseconds}ms`;
  const tenths = Math.round(seconds * 10);
  if (tenths < 600) return `${(tenths / 10).toFixed(1)}s`;
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}m ${twoDigits(whole % 60)}s`;
}

export function wholeSeconds(seconds: number) {
  const whole = Math.floor(seconds);
  return whole < 60 ? `${whole}s` : formatDuration(whole);
}

export const elapsed = (from: number, until = Date.now()) => wholeSeconds(Math.max(0, until - from) / 1000);

export function measureProcess(since?: Measurements): Measurements {
  const { maxRSS, userCPUTime, systemCPUTime } = process.resourceUsage();
  return {
    seconds: process.uptime() - (since?.seconds ?? 0),
    peakBytes: maxRSS * 1024,
    cpuSeconds: (userCPUTime + systemCPUTime) / 1e6 - (since?.cpuSeconds ?? 0),
  };
}

export type Measurements = { seconds: number; peakBytes: number; cpuSeconds: number };

type CompactionFigures = { before?: number; after?: number; cost?: number; isIdle?: boolean };

export function formatCompaction({ before, after, cost, isIdle }: CompactionFigures) {
  const sizes = before && after ? `${compactCount(before)} → ${compactCount(after)}` : undefined;
  const what = isIdle ? "Compacted while idle" : "Compacted";
  return [what, sizes, formatCost(cost)].filter((part) => part !== undefined).join(" · ");
}
