import type { Front } from "~/agent/terminals/foreground.ts";
import type { VirtualScreen } from "~/console/rendering/virtual-screen.ts";

const ASKS_FOR_SECRET =
  /\b(pass(word|phrase)|token|pin|otp|api[ _-]?key|secret( access)?[ _-]?key|client secret|(verification|security|access|login|authenti\w+|one-time|\d-digit) code)\b(?:[^()]|\([^()]*\))*[:?]$/i;

export type Secret = "hidden" | "asked";

function besides(row: string, own: string) {
  if (!own) return row;
  if (row.endsWith(own)) return row.slice(0, -own.length).trimEnd();
  return own.endsWith(row) ? "" : row;
}

type Asking = {
  screen: VirtualScreen;
  hidesTyping: boolean;
  typed: string;
  front: () => Promise<Front>;
};

export async function secretAsked({ screen, hidesTyping, typed, front }: Asking): Promise<Secret | undefined> {
  if (hidesTyping) return "hidden";
  if (!ASKS_FOR_SECRET.test(besides(screen.cursorLine(), typed.trimEnd()))) return undefined;
  const isFileOfAProgram = screen.isAlternate() && (await front()).kind !== "multiplexer";
  return isFileOfAProgram ? undefined : "asked";
}
