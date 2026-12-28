import { expect, test } from "bun:test";
import { renderToolGroup, type ToolCall } from "~/console/components/tool-group.ts";
import { sentMessage } from "~/console/prompts/message.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import { createPalette } from "~/console/rendering/palette.ts";

const palette = createPalette({ COLORTERM: "truecolor" });

const dotOf = (state: ToolCall["state"]) =>
  renderToolGroup([{ id: "1", name: "read", args: { path: "a" }, state }], 40, palette)[0]!.split(" ")[0];

test("the dot is green while the work runs, gray when done and red when failed", () => {
  expect(dotOf("running")).toBe(palette.accent("●"));
  expect(dotOf("done")).toBe(palette.text("●"));
  expect(dotOf("failed")).toBe(palette.removed("●"));
});

test("the green is the one of the logo, and deep enough to read on a light background", () => {
  expect(palette.accent("x")).toContain("38;2;53;212;145");
  expect(createPalette({ COLORTERM: "truecolor", COLORFGBG: "0;15" }).accent("x")).toContain("38;2;18;112;75");
  expect(createPalette({}).accent("x")).toContain("38;5;");
  expect(createPalette({ NO_COLOR: "1" }).accent("x")).toBe("x");
});

test("only the key names of a hint are green", () => {
  const hint = "enter again sends it now · ctrl+o · x twice stops";
  const painted = keyed(hint, palette);
  for (const key of ["enter again", "ctrl+o", "x"]) expect(painted).toContain(palette.accent(key));
  expect(painted).toContain(palette.dim(" sends it now · "));
  expect(Bun.stripANSI(painted)).toBe(hint);
});

test("the mark of a sent message is green and its text is not", () => {
  expect(sentMessage("go", palette)).toBe(`${palette.accent("›")} ${palette.text("go")}`);
});

test("a failed call has its verb and the count of the group in red", () => {
  const failed = { id: "1", name: "edit", args: { path: "a" }, state: "failed", reason: "no" } satisfies ToolCall;
  const [alone] = renderToolGroup([failed], 40, palette);
  expect(alone).toContain(`${palette.removed("Couldn't edit")} ${palette.muted("a · no")}`);
  const [summary] = renderToolGroup([failed, { ...failed, id: "2" }], 40, palette);
  expect(summary).toContain(`${palette.removed("✗")}${palette.dim(" · ")}${palette.removed("2 failed")}`);
});

test.each(["x stop", "x close", "c continue", "i includes", "r goes", "o goes"])("the key of %s is green", (part) => {
  const [key] = part.split(" ") as [string];
  expect(keyed(`enter read · ${part}`, palette)).toContain(`${palette.accent(key)}${palette.dim(part.slice(1))}`);
});

test("a key asked for again is green, and a letter in a sentence is not", () => {
  expect(keyed("press x again to stop", palette)).toContain(palette.accent("x"));
  expect(keyed("A task opens after a run", palette)).toBe(palette.dim("A task opens after a run"));
});
