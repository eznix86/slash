import { expect, spyOn, test } from "bun:test";
import { createAnnouncements } from "~/console/announcements.ts";
import { type ClosingFigures, formatDuration, formatMeasurements, type TimedBy } from "~/console/measurements.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import type { Report } from "~/console/report.ts";

test.each([
  [0.85, "850ms"],
  [0.9996, "1.0s"],
  [4.24, "4.2s"],
  [59.94, "59.9s"],
  [59.96, "1m 00s"],
  [125, "2m 05s"],
])("%d seconds is written %s", (seconds, text) => {
  expect(formatDuration(seconds)).toBe(text);
});

test("duration, peak memory and CPU share, which can pass 100", () => {
  const peakBytes = 85 * 1024 * 1024;
  expect(formatMeasurements({ seconds: 4.2, peakBytes, cpuSeconds: 0.126 })).toBe("4.2s · 85 MB · 3% CPU");
  expect(formatMeasurements({ seconds: 2, peakBytes, cpuSeconds: 3 })).toBe("2.0s · 85 MB · 150% CPU");
});

const measured = { seconds: 4.2, peakBytes: 15 * 1024 * 1024, cpuSeconds: 0.126 };
const BASE = "4.2s · 15 MB · 3% CPU";

test("tokens over the window, cache hit and cost follow the program figures", () => {
  const figures = { tokens: 217_400, contextWindow: 1_000_000, cacheShare: 0.991, cost: 26.171 };
  expect(formatMeasurements(measured, figures)).toBe(`${BASE} · 217K/1M · CH 99% · $26.17`);
});

test.each([
  ["claude-opus-5-6", "opus-5-6"],
  ["anthropic/claude-haiku-5-5", "haiku-5-5"],
  ["gpt-6", "gpt-6"],
])("the model %s stands before the tokens as %s", (model, name) => {
  expect(formatMeasurements(measured, { model, tokens: 1000 })).toBe(`${BASE} · ${name} · 1K`);
});

test.each([
  [850, "850"],
  [999, "999"],
  [1000, "1K"],
  [6400, "6K"],
  [12_400, "12K"],
  [999_400, "999K"],
  [999_600, "1M"],
  [1_000_000, "1M"],
  [1_048_576, "1M"],
  [1_200_000, "1.2M"],
])("%d tokens are written %s", (tokens, text) => {
  expect(formatMeasurements(measured, { tokens })).toBe(`${BASE} · ${text}`);
});

test.each([
  ["nothing is known", {}],
  ["all are zero", { tokens: 0, contextWindow: 200_000, cacheShare: 0, cost: 0 }],
  ["all round to zero", { cacheShare: 0.004, cost: 0.004 }],
])("no zero and no empty place when %s", (_name, figures) => {
  expect(formatMeasurements(measured, figures)).toBe(BASE);
});

test("time, memory and CPU stay, also at 0% CPU", () => {
  expect(formatMeasurements({ seconds: 4.2, peakBytes: 0, cpuSeconds: 0 })).toBe("4.2s · 0 MB · 0% CPU");
});

test.each([
  [0.006, "CH 1%"],
  [0.994, "CH 99%"],
  [0.9999, "CH 99%"],
  [1, "CH 100%"],
])("a cache share of %d is written %s", (cacheShare, text) => {
  expect(formatMeasurements(measured, { cacheShare })).toBe(`${BASE} · ${text}`);
});

test.each([
  [0.005, "$0.01"],
  [1204.5, "$1,204.50"],
])("a cost of %d is written %s", (cost, text) => {
  expect(formatMeasurements(measured, { cost })).toBe(`${BASE} · ${text}`);
});

const HOST = { seconds: 4, peakBytes: 15 * 1024 * 1024, cpuSeconds: 50 };

function closingLine(figures: ClosingFigures, meter: { since?: typeof HOST; timedBy: TimedBy | undefined }) {
  const lines: string[] = [];
  const report = { measurements: (line: string) => void lines.push(line) } as unknown as Report;
  using _uptime = spyOn(process, "uptime").mockReturnValue(160);
  const cardStyle = () => ({ palette: createPalette({ NO_COLOR: "1" }), columns: 80 });
  createAnnouncements({ report, rest() {}, showAllText() {}, cardStyle }).measurements(figures, meter, "/undo");
  return lines.join("\n");
}

const sixtySecondsIn = { seconds: 60, peakBytes: 0, cpuSeconds: 0 };

test("a screen-timed line has the seconds of this process and the memory and CPU of the host", () => {
  const line = closingLine({ measured: HOST }, { since: sixtySecondsIn, timedBy: "screen" });

  expect(line).toBe("1m 40s · 15 MB · 50% CPU");
});

test("a screen-timed line without a start counts from the start of this process", () => {
  const line = closingLine({ measured: HOST }, { timedBy: "screen" });

  expect(line).toBe("2m 40s · 15 MB · 31% CPU");
});

test("a host-timed line keeps the seconds, memory and CPU of the host", () => {
  const line = closingLine({ measured: { ...HOST, seconds: 200 } }, { since: sixtySecondsIn, timedBy: "host" });

  expect(line).toBe("3m 20s · 15 MB · 25% CPU");
});

test("a line without figures from a host measures this process", () => {
  const line = closingLine({}, { since: sixtySecondsIn, timedBy: undefined });

  expect(line).toStartWith("1m 40s · ");
});
