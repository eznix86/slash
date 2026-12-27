import {
  type ClosingFigures,
  formatMeasurements,
  type Measurements,
  measureProcess,
  type TimedBy,
} from "~/console/measurements.ts";
import { clean } from "~/console/rendering/clean.ts";
import { flatten, oneLine } from "~/console/rendering/one-line.ts";
import type { Report } from "~/console/report.ts";

export type AnnouncementsOptions = { report: Report; rest: () => void; showAllText: () => void };

type Meter = { since?: Measurements; timedBy: TimedBy | undefined };

function spent(host: Measurements | undefined, { since, timedBy }: Meter) {
  if (!host) return measureProcess(since);
  return timedBy === "screen" ? { ...host, seconds: measureProcess(since).seconds } : host;
}

export function createAnnouncements({ report, rest, showAllText }: AnnouncementsOptions) {
  function status(kind: "print" | "note" | "warn" | "fail", text: string) {
    showAllText();
    report[kind](text);
  }

  return {
    intro(text: string) {
      report.intro(clean(text));
    },
    print(lines: string[]) {
      status("print", clean(lines.join("\n")));
    },
    note(text: string) {
      status("note", clean(text));
    },
    warn(text: string) {
      status("warn", oneLine(clean(text)));
    },
    fail(text: string) {
      rest();
      status("fail", flatten(clean(text)));
    },
    startMeter: () => measureProcess(),
    measurements(figures: ClosingFigures, meter: Meter) {
      rest();
      report.measurements(formatMeasurements(spent(figures.measured, meter), figures));
    },
  };
}
