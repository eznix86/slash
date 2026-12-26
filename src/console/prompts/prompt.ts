import { Interrupted } from "~/support/interrupt.ts";
import { HIDE_CURSOR, SHOW_CURSOR } from "~/console/rendering/escapes.ts";
import { toRows } from "~/console/rendering/rows.ts";
import type { Block, Screen } from "~/console/rendering/screen.ts";
import type { Keyboard } from "~/console/prompts/keyboard.ts";
import type { Key } from "~/console/prompts/keys.ts";
import { restoreOnExit } from "~/support/restore-on-exit.ts";

export type Prompt<T> = {
  lines: (columns: number) => string[];
  press: (key: Key) => { answer: T } | undefined;
  leaves?: (answer: T) => string[];
  takesEscape?: boolean;
  opens?: (take: (result: { answer: T } | undefined) => void) => Disposable;
};

export type PromptOptions = {
  screen: Screen;
  keyboard: Keyboard;
  drawnOn: NodeJS.WriteStream;
  write: (escape: string) => void;
  signal?: AbortSignal;
};

export async function runPrompt<T>(
  { lines, press, leaves, takesEscape, opens }: Prompt<T>,
  options: PromptOptions,
): Promise<T> {
  const { screen, keyboard, drawnOn, write, signal } = options;
  signal?.throwIfAborted();
  let shown = lines;
  const block: Block = {
    kind: "prompt",
    rows: (columns) => shown(columns).flatMap((line) => toRows(line, columns)),
    canMoveDown: () => true,
    freeze() {},
  };
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  let isAnswered = false;
  let isLeaving = false;

  function finish(settle: () => void) {
    isAnswered = true;
    settle();
  }

  function take(result: { answer: T } | undefined) {
    if (!result || isAnswered) return;
    const left = leaves?.(result.answer) ?? [];
    shown = () => left;
    isLeaving = true;
    finish(() => resolve(result.answer));
  }

  function onKeys() {
    let key: Key | undefined;
    while (!isAnswered && (key = keyboard.next())) {
      if (key.name === "cancel" || (key.name === "escape" && !takesEscape))
        return finish(() => reject(new Interrupted()));
      take(press(key));
    }
    if (!isAnswered) screen.paint();
  }

  const onAbort = () => finish(() => reject(signal!.reason));
  const onResize = () => screen.paint();

  using _held = keyboard.hold();
  using _cursor = restoreOnExit(() => write(SHOW_CURSOR));
  try {
    write(HIDE_CURSOR);
    screen.open(block);
    screen.paint();
    drawnOn.on("resize", onResize);
    signal?.addEventListener("abort", onAbort);
    using _opened = opens?.((result) => {
      take(result);
      if (!isAnswered) screen.paint();
    });
    using _listening = keyboard.listen(onKeys);
    return await promise;
  } finally {
    drawnOn.off("resize", onResize);
    signal?.removeEventListener("abort", onAbort);
    if (!isLeaving) shown = () => [];
    screen.commit();
  }
}
