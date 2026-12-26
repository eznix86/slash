import type { Front } from "~/agent/terminals/foreground.ts";
import { bytesOfKey } from "~/agent/terminals/key-names.ts";
import type { TerminalState } from "~/agent/terminals/live.ts";
import type { Pty } from "~/agent/terminals/pty.ts";
import { type Secret, secretAsked } from "~/agent/terminals/secret-prompt.ts";
import { type PendingLine, typedInto } from "~/agent/terminals/shell-lines.ts";
import type { Mark, Settled, Wait, Waits } from "~/agent/terminals/waiting.ts";
import type { VirtualScreen } from "~/console/rendering/virtual-screen.ts";
import { oneAtATime } from "~/support/one-at-a-time.ts";

const LINE_MS = 3000;
const KEY_PAUSE_MS = 40;
const ENTER = "\r";
const INTERRUPT = "\x03";
const LINE_OVER = new Set([ENTER, INTERRUPT, "\x15"]);
const PRINTED = /^[^\p{Cc}]*$/u;

export type Where = "program" | "shell" | "elsewhere" | "production";

export type Checked = { touches: number; as: Where; movedTo: (front: Front) => Promise<Where | undefined> };

type Outcome =
  | { kind: "sent" }
  | { kind: "ended"; hasTyped: boolean }
  | { kind: "secret"; how: Secret; hasTyped: boolean }
  | { kind: "changed"; hasTyped: false }
  | { kind: "moved"; to: Where; hasTyped: boolean };

export type Sent = Outcome & { mark: Mark; settled?: Settled };

export type Press = { wait?: Wait; checked?: Checked; signal?: AbortSignal };

type Keyed = {
  pty: Pty;
  screen: VirtualScreen;
  state: () => TerminalState;
  waiting: Waits;
  line: PendingLine;
  visitorGone: (signal?: AbortSignal) => Promise<void>;
};

export function createTyping({ pty, screen, state, waiting, line: started, visitorGone }: Keyed) {
  const turn = oneAtATime();
  let line = started;
  let echoed = "";
  let touches = 0;
  let unanswered: Mark | undefined;

  function writesFor(lines: string[], keys: string[]) {
    const usesApplicationCursor = screen.usesApplicationCursor();
    const presses = keys.map((key) => bytesOfKey(key, { usesApplicationCursor }));
    const typed = lines.flatMap((text, at) => (at === 0 ? [text] : [ENTER, text])).filter(Boolean);
    return [...typed, ...presses];
  }

  async function refusalBefore(bytes: string, isAfterEnter: boolean, hasTyped: boolean, checked?: Checked) {
    if (state().kind === "ended") return { kind: "ended", hasTyped } satisfies Outcome;
    if (!hasTyped && checked && checked.touches !== touches) return { kind: "changed", hasTyped } satisfies Outcome;
    const to = checked && (!hasTyped || isAfterEnter) ? await checked.movedTo(await pty.front()) : undefined;
    if (to) return { kind: "moved", to, hasTyped } satisfies Outcome;
    const asking = { screen, hidesTyping: pty.hidesTyping(), typed: echoed, front: pty.front };
    const how = bytes === INTERRUPT ? undefined : await secretAsked(asking);
    return how ? ({ kind: "secret", how, hasTyped } satisfies Outcome) : undefined;
  }

  async function write(writes: string[], { checked, signal }: Press): Promise<Sent> {
    let last = waiting.mark();
    for (const [at, bytes] of writes.entries()) {
      signal?.throwIfAborted();
      const refusal = await refusalBefore(bytes, writes[at - 1] === ENTER, at > 0, checked);
      if (refusal) return { ...refusal, mark: last };
      if (at === 0) touches++;
      last = waiting.mark();
      pty.write(bytes);
      if (LINE_OVER.has(bytes)) echoed = "";
      else if (PRINTED.test(bytes)) echoed += bytes;
      await Bun.sleep(KEY_PAUSE_MS);
      if (bytes === ENTER && at < writes.length - 1)
        await waiting.settle({ milliseconds: LINE_MS, after: last }, signal);
    }
    return { kind: "sent", mark: last };
  }

  async function writeInTurn(lines: string[], keys: string[], press: Press) {
    const writes = writesFor(lines, keys);
    return turn(async () => {
      const { wait, checked, signal } = press;
      if (unanswered) await waiting.settle({ milliseconds: LINE_MS, after: unanswered }, signal);
      await visitorGone(signal);
      const seen = wait?.until === undefined ? 0 : waiting.occurrences(wait.until);
      const sent = await write(writes, press);
      const hasTyped = sent.kind === "sent" || sent.hasTyped;
      if (hasTyped && checked?.as !== "program") line = typedInto(line, lines, keys).after;
      if (hasTyped && wait) unanswered = sent.mark;
      return { sent, seen };
    });
  }

  async function press(lines: string[], keys: string[], options: Press = {}): Promise<Sent> {
    const { sent, seen } = await writeInTurn(lines, keys, options);
    const { wait, signal } = options;
    if (!wait || (sent.kind !== "sent" && !sent.hasTyped)) return sent;
    try {
      return { ...sent, settled: await waiting.settle({ ...wait, seen, after: sent.mark }, signal) };
    } finally {
      if (unanswered === sent.mark) unanswered = undefined;
    }
  }

  return {
    turn,
    press,
    line: () => line,
    touches: () => touches,
    touched: () => void touches++,
    userPressed() {
      touches++;
      echoed = "";
    },
    userLeft({ hasEndedTheLine }: { hasEndedTheLine: boolean }) {
      line = { at: { kind: "lost" }, begun: "", isUnsure: !hasEndedTheLine };
    },
  };
}
