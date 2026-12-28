import { expect, test } from "bun:test";
import { type SandboxKey, sandboxPrompt, type SandboxRow } from "~/console/prompts/sandbox-list.ts";
import { createPalette } from "~/console/rendering/palette.ts";

const row = (id: string): SandboxRow => ({ id, name: id, status: "", keys: { d: "deny" } });

function open(...ids: string[]) {
  let rows = ids.map(row);
  const pressed: string[] = [];
  const source = {
    rows: () => rows,
    warnings: () => [],
    said: () => undefined,
    press: (on: SandboxRow, key: SandboxKey) => void pressed.push(`${key} ${on.id}`),
  };
  const prompt = sandboxPrompt(source, undefined, createPalette({ NO_COLOR: "1" }), () => 30);
  const selected = () =>
    prompt
      .lines(60)
      .find((line) => line.startsWith("›"))!
      .slice(2)
      .trim();
  selected();
  return {
    pressed,
    selected,
    change(...ids: string[]) {
      rows = ids.map(row);
    },
    press: (text: string) => prompt.press({ name: "text", text }),
    down: () => prompt.press({ name: "down" }),
  };
}

test("after the selected row is gone, a row that is added does not move the highlight", () => {
  const list = open("a", "b", "c");
  list.down();
  list.change("a", "c");
  expect(list.selected()).toBe("c");
  list.change("new", "a", "c");
  expect(list.selected()).toBe("c");
});

test("a key just after another row came under the highlight by itself does nothing", async () => {
  const list = open("a", "b");
  list.change("b");
  list.press("d");
  expect(list.selected()).toBe("b");
  list.press("d");
  expect(list.pressed).toEqual([]);
  await Bun.sleep(320);
  list.press("d");
  expect(list.pressed).toEqual(["d b"]);
});

test("a move of the person is taken at once", () => {
  const list = open("a", "b");
  list.down();
  list.press("d");
  expect(list.pressed).toEqual(["d b"]);
});
