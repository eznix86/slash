import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { messageOf } from "~/support/message-of.ts";

const SETTLE_MS = 500;
const NO_LEVELS = "This model has no thinking levels";

export type ThinkingBinding = {
  levels: readonly ModelThinkingLevel[];
  chosen?: ModelThinkingLevel;
  inEffect?: ModelThinkingLevel;
  apply: (level: ModelThinkingLevel) => Promise<void>;
};

export type ThinkingSwitchOptions = { show: (text: string) => void; warn: (message: string) => void };

export function createThinkingSwitch({ show, warn }: ThinkingSwitchOptions) {
  let bound: ThinkingBinding | undefined;
  let chosen: ModelThinkingLevel | undefined;
  let inEffect: ModelThinkingLevel | undefined;
  let pending: ModelThinkingLevel | undefined;
  let timer: Timer | undefined;
  let applied: Promise<unknown> = Promise.resolve();

  const named = (level: ModelThinkingLevel) => `thinking ${level}`;

  function flush() {
    clearTimeout(timer);
    if (!bound || pending === undefined) return applied;
    const change = bound.apply(pending).catch((error) => warn(messageOf(error)));
    pending = undefined;
    applied = Promise.all([applied, change]);
    return applied;
  }

  return {
    flush,
    chosen: () => chosen && named(chosen),
    use(binding: ThinkingBinding): AsyncDisposable {
      bound = binding;
      ({ chosen, inEffect } = binding);
      return {
        async [Symbol.asyncDispose]() {
          await flush();
          if (bound !== binding) return;
          bound = undefined;
          chosen = undefined;
        },
      };
    },
    choose(level: ModelThinkingLevel) {
      if (level === chosen) return applied;
      chosen = inEffect = pending = level;
      return flush();
    },
    press() {
      if (!bound) return;
      const { levels } = bound;
      if (levels.length < 2) return show(NO_LEVELS);
      const next = levels[(levels.indexOf(inEffect!) + 1) % levels.length]!;
      chosen = inEffect = pending = next;
      clearTimeout(timer);
      timer = setTimeout(flush, SETTLE_MS);
      show(named(next));
    },
  };
}

export type ThinkingSwitch = ReturnType<typeof createThinkingSwitch>;
