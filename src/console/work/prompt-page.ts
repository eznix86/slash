import type { Prompt } from "~/console/prompts/prompt.ts";
import type { Move, Page, PageControls } from "~/console/work/page.ts";

export function promptPage<T>(prompt: Prompt<T>, answered: (answer: T) => Move | undefined): Page {
  let controls: PageControls | undefined;

  function take(result: { answer: T } | undefined) {
    const move = result && answered(result.answer);
    if (move) controls?.move(move);
    else controls?.repaint();
  }

  return {
    lines: ({ columns }, news) => prompt.lines(columns, news),
    takesEscape: prompt.takesEscape,
    press: (key) => take(prompt.press(key)),
    open(given) {
      controls = given;
      const opened = prompt.opens?.(take);
      return { [Symbol.dispose]: () => opened?.[Symbol.dispose]() };
    },
  };
}
