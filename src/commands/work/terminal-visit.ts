import type { Conversation } from "~/agent/conversation.ts";
import type { VisitFrame, VisitStep } from "~/agent/terminals/visit.ts";
import { createKeyFinder } from "~/commands/work/leave-key.ts";
import { PROGRAM_MODES_OFF } from "~/console/rendering/modes.ts";
import type { Terminal } from "~/console/terminal.ts";
import { restoreOnExit } from "~/support/restore-on-exit.ts";
import { within } from "~/support/socket-messages.ts";

const OWN_SCREEN = "\x1b[?1049h";
const AS_BEFORE = `${PROGRAM_MODES_OFF}\x1b[?1049l`;
const ENTER_KEYS = ["\r", "\n", "\x1b[13u", "\x1bOM"];
const LEAVE_KEYS = ["\x1d", "\x1b[93;5u"];
const ENTERING_MS = 15_000;
const LEAVING_MS = 3000;
const GOES_ON = "Left the terminal. Its program goes on";
const NOT_ANSWERING = "Left the terminal. It does not respond";

type Shown = {
  columns: number;
  rows: number;
  write: (text: string, done?: () => void) => unknown;
  on: (event: "resize", listener: () => void) => unknown;
  off: (event: "resize", listener: () => void) => unknown;
};

type Over =
  Exclude<VisitFrame, { kind: "entered" | "output" }> | { kind: "byUser" } | { kind: "viewsClosed" } | { kind: "lost" };

function farewellOf(over: Exclude<Over, { kind: "byUser" | "viewsClosed" }>, name: string) {
  switch (over.kind) {
    case "ended":
      return { line: `${name} has ended`, note: `The program ended · ${over.how}` };
    case "closed":
      return { line: `${name} was closed`, note: "The terminal was closed. Its program was ended" };
    case "left":
      return { line: `The visit of ${name} ended`, note: GOES_ON };
    case "lost":
      return { line: `${name} does not respond`, note: NOT_ANSWERING };
  }
}

const sizeOf = (shown: Shown) => ({ columns: shown.columns || 80, rows: shown.rows || 24 });

type Visit = (step: VisitStep) => Promise<VisitFrame>;

async function entered(visit: Visit, size: ReturnType<typeof sizeOf>) {
  let isAnswered = false;
  const entering = visit({ kind: "enter", ...size }).finally(() => (isAnswered = true));
  try {
    return await within(ENTERING_MS, entering);
  } catch (error) {
    if (!isAnswered) void visit({ kind: "leave" }).catch(() => {});
    throw error;
  }
}

type Options = { closed: AbortSignal; shown?: Shown };

export async function visitTerminal(
  terminal: Terminal,
  conversation: Conversation,
  job: number,
  { closed, shown = process.stderr }: Options,
) {
  const visit = (step: VisitStep) => conversation.visitTerminal(job, step);
  const interrupted = Promise.withResolvers<Over>();
  const acknowledged = Promise.withResolvers<void>();
  const keyIn = createKeyFinder();
  const typedAfter: Buffer[] = [];
  const visited = (note: string) => ({ note, typedAfter: Buffer.concat(typedAfter) });
  let typesInto: "program" | "farewell" | "list" = "program";

  function goBack(after: Buffer) {
    typesInto = "list";
    typedAfter.push(after);
  }

  function take(keys: Uint8Array) {
    const typed = Buffer.from(keys);
    switch (typesInto) {
      case "program": {
        const leave = keyIn(typed, LEAVE_KEYS);
        const bytes = typed.subarray(0, leave?.start);
        if (bytes.length > 0) send({ kind: "type", keys: bytes.toString("base64") });
        if (!leave) return;
        goBack(typed.subarray(leave.end));
        return interrupted.resolve({ kind: "byUser" });
      }
      case "farewell": {
        const enter = keyIn(typed, ENTER_KEYS);
        if (!enter) return;
        goBack(typed.subarray(enter.end));
        return acknowledged.resolve();
      }
      case "list":
        return void typedAfter.push(typed);
      default:
        return typesInto satisfies never;
    }
  }

  using lent = new DisposableStack();
  lent.use(terminal.lend(take));
  const entering = entered(visit, sizeOf(shown));
  let sent = entering.then(
    () => true,
    () => false,
  );
  function send(step: VisitStep) {
    sent = sent
      .then(async (isEntered) => {
        if (isEntered) await visit(step);
        return isEntered;
      })
      .catch(() => {
        interrupted.resolve({ kind: "lost" });
        return true;
      });
  }
  function viewsClosed() {
    lent.dispose();
    interrupted.resolve({ kind: "viewsClosed" });
    acknowledged.resolve();
  }
  closed.addEventListener("abort", viewsClosed);
  const leave = () =>
    within(
      LEAVING_MS,
      sent.then(() => visit({ kind: "leave" })),
    ).then(
      () => true,
      () => false,
    );

  const first = await entering;
  if (first.kind !== "entered") throw new Error("This terminal is closed");
  if (closed.aborted) {
    await leave();
    return visited(GOES_ON);
  }
  const resize = () => send({ kind: "resize", ...sizeOf(shown) });
  const drawn = (output: string) => new Promise<void>((resolve) => void shown.write(output, () => resolve()));

  async function watch(): Promise<Over> {
    for (;;) {
      const frame = await Promise.race([interrupted.promise, visit({ kind: "watch" })]);
      if (frame.kind === "entered") throw new Error("The visit was entered twice");
      if (frame.kind !== "output" && frame.kind !== "ended") return frame;
      await Promise.race([drawn(frame.output), interrupted.promise]);
      if (frame.kind === "ended") return frame;
    }
  }

  lent.use(restoreOnExit(() => void shown.write(AS_BEFORE)));
  shown.write(`${OWN_SCREEN}${first.output}`);
  shown.on("resize", resize);
  try {
    const over = await watch().catch((): Over => ({ kind: "lost" }));
    if (over.kind === "viewsClosed" || over.kind === "byUser")
      return visited((await leave()) ? GOES_ON : NOT_ANSWERING);
    const farewell = farewellOf(over, first.name);
    typesInto = "farewell";
    shown.write(`${PROGRAM_MODES_OFF}\x1b[${sizeOf(shown).rows};1H\x1b[K${farewell.line} · enter goes back`);
    await leave();
    await acknowledged.promise;
    return visited(farewell.note);
  } finally {
    shown.off("resize", resize);
    closed.removeEventListener("abort", viewsClosed);
  }
}
