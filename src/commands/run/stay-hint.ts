import type { Terminal } from "~/console/terminal.ts";
import type { Clock } from "~/support/clock.ts";

export const HINT_AFTER_MS = 30_000;
export const HINT_SHOWN_MS = 10_000;
export const LOOK_AGAIN_MS = 1000;
export const STAY_HINT = ["still working", "you can close the terminal, it goes on", "ctrl+b gives your shell back"];

export function hintThatItGoesOn(terminal: Pick<Terminal, "showHint" | "isAsking">, clock: Clock): Disposable {
  let due = clock.after(HINT_AFTER_MS, show);

  function show() {
    if (terminal.isAsking()) return void (due = clock.after(LOOK_AGAIN_MS, show));
    terminal.showHint(STAY_HINT);
    due = clock.after(HINT_SHOWN_MS, () => terminal.showHint(undefined));
  }

  return {
    [Symbol.dispose]() {
      due[Symbol.dispose]();
      terminal.showHint(undefined);
    },
  };
}
