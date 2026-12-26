import { expect, test } from "bun:test";
import type { App } from "~/app.ts";
import { EMPTY } from "~/commands/work/snapshot.ts";
import { moreEnded, workRows } from "~/commands/work/kinds.ts";
import { taskListPrompt, type TaskSource } from "~/console/prompts/task-list.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import type { Task } from "~/tasks/state.ts";

const task = (id: number, state: Task["state"]) =>
  ({ record: { id, title: `task ${id}`, folder: "/tmp", startedAt: 0 }, state }) as Task;

const ended = Array.from({ length: 17 }, (_, index) => task(index + 1, { kind: "finished", at: index }));
const waiting = task(18, { kind: "waiting", asking: false, jobs: [], schedules: [] });
const app = { clock: { now: () => 0 } } as unknown as App;
const listing = { ...EMPTY, all: [...ended, waiting] };

test("ended tasks come last, the five newest only, and the rest is counted", () => {
  const titles = workRows(app, listing).map((row) => row.title);

  expect(titles).toEqual(["18", "17", "16", "15", "14", "13"].map((id) => `#${id} task ${id}`));
  expect(moreEnded(listing)).toBe("12 more ended tasks: / tasks");
});

test("a list that fills the screen shows as many rows as fit", () => {
  const rows = Array.from({ length: 30 }, (_, job) => ({
    target: { kind: "command" as const, job },
    title: `command ${job}`,
    status: "1s",
    state: "under" as const,
    heading: job === 0 ? "Commands" : undefined,
  }));
  const source: TaskSource = {
    title: "",
    empty: "",
    fillsScreen: true,
    rows: () => rows,
    problem: () => undefined,
    confirm: () => {},
  };
  const listed = (height: number) => taskListPrompt(source, createPalette({}), () => height).lines(80);

  expect(listed(40).join("\n")).toContain("command 29");
  expect(listed(20).length).toBeLessThanOrEqual(20);
  expect(listed(20).length).toBeGreaterThan(14);
});
