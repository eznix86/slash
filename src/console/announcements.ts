import {
  type ClosingFigures,
  formatMeasurements,
  type Measurements,
  measureProcess,
  type TimedBy,
} from "~/console/measurements.ts";
import { type CardStyle, changedCard } from "~/console/changed-card.ts";
import { clean } from "~/console/rendering/clean.ts";
import { flatten, oneLine } from "~/console/rendering/one-line.ts";
import type { Report } from "~/console/report.ts";
import type { ChangedFiles } from "~/undo/changed-files.ts";

export type AnnouncementsOptions = {
  report: Report;
  rest: () => void;
  showAllText: () => void;
  cardStyle: () => Omit<CardStyle, "undo">;
};

type Meter = { since?: Measurements; timedBy: TimedBy | undefined };

function spent(host: Measurements | undefined, { since, timedBy }: Meter) {
  if (!host) return measureProcess(since);
  return timedBy === "screen" ? { ...host, seconds: measureProcess(since).seconds } : host;
}

export function createAnnouncements({ report, rest, showAllText, cardStyle }: AnnouncementsOptions) {
  function status(kind: "print" | "note" | "verbatim" | "warn" | "fail", text: string) {
    showAllText();
    report[kind](text);
  }

  function changes(changed: ChangedFiles, undo: string) {
    rest();
    report.changes(changedCard(changed, { ...cardStyle(), undo }));
  }

  return {
    changes,
    intro(text: string) {
      report.intro(clean(text));
    },
    print(lines: string[]) {
      status("print", clean(lines.join("\n")));
    },
    page(painted: string) {
      status("print", painted);
    },
    note(text: string) {
      status("note", clean(text));
    },
    verbatim(text: string) {
      status("verbatim", clean(text));
    },
    warn(text: string) {
      status("warn", oneLine(clean(text)));
    },
    fail(text: string) {
      rest();
      status("fail", flatten(clean(text)));
    },
    startMeter: () => measureProcess(),
    measurements(figures: ClosingFigures, meter: Meter, undo: string) {
      rest();
      if (figures.changed) changes(figures.changed, undo);
      report.measurements(formatMeasurements(spent(figures.measured, meter), figures));
    },
  };
}
