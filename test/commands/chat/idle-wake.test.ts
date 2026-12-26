import type { Chosen, Work } from "~/commands/work/work.ts";
import { expect, test } from "bun:test";
import type { ConversationStatus } from "~/agent/jobs/status.ts";
import type { EntryId } from "~/agent/conversation.ts";
import { nextInput } from "~/commands/chat/idle-prompt.ts";
import type { Stay } from "~/commands/chat/stay.ts";
import type { Terminal } from "~/console/terminal.ts";
import { emptyInput } from "~/console/prompts/input.ts";

const status: ConversationStatus = {
  jobs: [],
  isRunning: false,
  isTelling: false,
  schedules: { isTicking: false, active: [] },
  noticed: 4 as EntryId,
  answered: 5 as EntryId,
};

const noWork = (show = () => {}) =>
  ({
    onChoice: () => ({ [Symbol.dispose]() {} }),
    show,
    snapshot: () => ({ own: { jobs: [], schedules: [] } }),
  }) as unknown as Work;

test("an answer that ended before the prompt opened still wakes the chat", async () => {
  const conversation = { status: (after?: string) => (after ? new Promise(() => {}) : Promise.resolve(status)) };
  const terminal = {
    askMessage: (signal: AbortSignal) =>
      new Promise((_resolve, reject) => {
        signal.throwIfAborted();
        signal.addEventListener("abort", () => reject(signal.reason));
      }),
  } as unknown as Terminal;
  const stay = { kind: "local", conversation } as unknown as Stay;

  let shown = 0;
  const next = await nextInput(terminal, stay, {
    seen: 4 as EntryId,
    draft: { input: emptyInput },
    work: noWork(() => void shown++),
    compaction: async () => undefined,
  });

  expect(shown).toBe(0);
  expect(next).toEqual({ kind: "woken", noticed: 5 as EntryId });
});

test("the prompt opens when the running work is known, so leaving never misses it", async () => {
  const known = Promise.withResolvers<ConversationStatus>();
  const schedule = { id: "1", title: "check", prompt: "check", when: "0 9 * * *", next: 0 };
  const conversation = {
    status: (after?: string) => (after ? new Promise(() => {}) : known.promise),
    questions: () => new Promise(() => {}),
  };
  const warnings: (string | undefined)[] = [];
  const terminal = {
    askMessage: async (_signal: AbortSignal, question: Parameters<Terminal["askMessage"]>[1]) => {
      warnings.push(question?.leaveWarning?.("Esc", ""));
      return "";
    },
  } as unknown as Terminal;
  const stay = { kind: "local", conversation } as unknown as Stay;

  const next = nextInput(terminal, stay, {
    seen: 5 as EntryId,
    draft: { input: emptyInput },
    compaction: async () => undefined,
    work: noWork(),
  });
  await Bun.sleep(5);
  known.resolve({ ...status, schedules: { isTicking: true, active: [schedule] } });

  expect(await next).toEqual({ kind: "left" });
  expect(warnings).toEqual(["Esc again pauses 1 schedule"]);
});

test("a task chosen before the running work is known is opened", async () => {
  const known = Promise.withResolvers<ConversationStatus>();
  const conversation = {
    status: (after?: string) => (after ? new Promise(() => {}) : known.promise),
    questions: () => new Promise(() => {}),
  };
  const terminal = {
    askMessage: async (signal: AbortSignal) => void signal.throwIfAborted(),
  } as unknown as Terminal;
  const chosen: Chosen = { kind: "open", target: { kind: "task", id: 1 } };
  const choosers: ((chosen: Chosen) => void)[] = [];
  const work = {
    ...noWork(),
    onChoice(choose: (chosen: Chosen) => void) {
      choosers.push(choose);
      return { [Symbol.dispose]() {} };
    },
  } as unknown as Work;

  const next = nextInput(terminal, { kind: "local", conversation } as unknown as Stay, {
    seen: 5 as EntryId,
    draft: { input: emptyInput },
    work,
    compaction: async () => undefined,
  });
  choosers[0]?.(chosen);
  known.resolve(status);

  expect(await next).toEqual({ kind: "chosen", chosen });
});
