import { expect, test } from "bun:test";
import { type TaskRow, taskListPrompt } from "~/console/prompts/task-list.ts";
import type { Palette } from "~/console/rendering/palette.ts";

const plain = new Proxy({} as Palette, { get: () => (text: string) => text });

const session = (id: string, isLive: boolean): TaskRow => ({
  target: { kind: "session", id, directory: "/nowhere/someone", isLive },
  title: id,
  status: "",
  state: "open",
});

test("the chosen row stays chosen when its session starts to work and the list is sorted again", () => {
  let rows = [session("first", false), session("second", false)];
  const source = { title: "", empty: "", rows: () => rows, problem: () => undefined, confirm() {} };
  const prompt = taskListPrompt(source, plain, () => 30);
  prompt.press({ name: "down" });
  rows = [session("second", true), session("first", false)];

  expect(prompt.lines(60).find((line) => line.startsWith("›"))).toContain("second");
});
