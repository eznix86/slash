import { join } from "node:path";
import { calls, heardIn, type Project } from "~test/support/jobs.ts";

export const DAY = 24 * 60 * 60 * 1000;

export const schedule = (title: string, when = "0 9 * * *", prompt = `please ${title}`) =>
  ["schedule", { action: "create", when, title, prompt }] as [string, object];

export const withClock = (project: Project, ...list: [name: string, args: object][]) => ({
  CLOCK_FILE: join(project.folder, "clock"),
  TZ: "UTC",
  ...calls(...list),
});

export const passTime = (project: Project, milliseconds: number) =>
  Bun.write(join(project.folder, "clock"), String(milliseconds));

export const promptsHeard = (project: Project, part: string) =>
  heardIn(project)
    .map((users) => users.at(-1)!)
    .filter((last) => last.includes(part));
