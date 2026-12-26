import { expect, test } from "bun:test";
import { createThinkingSwitch } from "~/console/thinking-switch.ts";

test("several quick presses are applied once, with the last level", async () => {
  const applied: string[] = [];
  const shown: string[] = [];
  const thinking = createThinkingSwitch({ show: (text) => void shown.push(text), warn: () => {} });
  await using _bound = thinking.use({
    levels: ["off", "low", "high"],
    inEffect: "off",
    apply: async (level) => void applied.push(level),
  });

  thinking.press();
  thinking.press();
  thinking.press();
  thinking.press();
  expect(applied).toEqual([]);
  await Bun.sleep(700);

  expect(applied).toEqual(["low"]);
  expect(shown).toEqual(["thinking low", "thinking high", "thinking off", "thinking low"]);
});
