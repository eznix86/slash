import { readFileSync } from "node:fs";
import type { Clock } from "~/support/clock.ts";

function textIn(file: string) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

export function clockFrom(file: string): Clock {
  const now = () => Date.now() + Number(textIn(file) ?? 0);
  return {
    now,
    zone: () => textIn(`${file}-zone`),
    after(milliseconds, ring) {
      const due = now() + milliseconds;
      const looking = setInterval(() => {
        if (now() < due) return;
        clearInterval(looking);
        ring();
      }, 20);
      return { [Symbol.dispose]: () => clearInterval(looking) };
    },
  };
}
