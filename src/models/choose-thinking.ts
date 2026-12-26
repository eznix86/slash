import type { ModelChoice } from "~/config/settings.ts";
import type { ModelChooser } from "~/models/choose-default.ts";
import { thinkingFor } from "~/models/thinking.ts";
import { Interrupted } from "~/support/interrupt.ts";

export async function chooseThinking({ catalog, settings, terminal }: ModelChooser, choice: ModelChoice) {
  const { name, levels, inEffect } = thinkingFor(catalog, choice, await settings.thinkingLevels());
  if (levels.length < 2) return;
  const options = levels.map((level) => ({
    value: level,
    label: level,
    tag: level === inEffect ? "current" : undefined,
  }));
  try {
    const level = await terminal.choose(`Thinking for ${name}`, options, inEffect);
    await settings.saveThinking(choice, level);
    terminal.note(`Thinking: ${level}`);
  } catch (error) {
    if (!(error instanceof Interrupted)) throw error;
  }
}
