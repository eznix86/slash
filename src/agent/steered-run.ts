import type { Waited } from "~/agent/jobs/waiting.ts";
import type { Moved } from "~/agent/jobs/front-commands.ts";
import { MOST_COMMANDS } from "~/agent/jobs/tools.ts";
import type { Conversation, MessageId, Settlement } from "~/agent/conversation.ts";
import type { Beside } from "~/agent/shell/beside.ts";
import { reportOfRan } from "~/agent/shell/ran.ts";
import type { Terminal } from "~/console/terminal.ts";
import { type Ran, shellLineIn } from "~/support/user-command.ts";
import type { Interrupt } from "~/support/interrupt.ts";

type Sent = { text?: string; ran?: Ran; submission: Promise<MessageId> };

export type Settled = { text?: string } & (Settlement | { kind: "rejected"; error: unknown });

export type SteeredRunOptions = {
  conversation: Conversation;
  terminal: Terminal;
  interrupt: Interrupt;
  beside?: Beside;
};

function waitingFor(count: number) {
  const word = count === 1 ? "Waiting for your command" : `Waiting for your ${count} commands`;
  return { word, asides: ["ctrl+c stops"] };
}

function noticeOf(moved: Moved) {
  switch (moved) {
    case "waits":
      return "Your message waits for the current step";
    case "full":
      return `${MOST_COMMANDS} commands already run in the background: your message waits`;
    case "sent":
    case "nothingQueued":
      return undefined;
    default:
      return moved satisfies never;
  }
}

export function openSteeredRun({ conversation, terminal, interrupt, beside }: SteeredRunOptions) {
  const sent: Sent[] = [];
  const started = Promise.withResolvers<void>();
  let queue: Promise<unknown> = started.promise;
  let added = () => {};
  let listening: Disposable | undefined;

  const recorded: Promise<unknown>[] = [];
  let isClosed = false;

  function record(ran: Ran) {
    const submission = queue.then(() => conversation.submit({ text: reportOfRan(ran), delivery: "record", ran }));
    queue = submission.catch(() => {});
    recorded.push(queue);
  }

  function tell(ran: Ran) {
    if (isClosed || ran.end.kind === "stopped") return record(ran);
    const submission = queue.then(() => conversation.submit({ text: reportOfRan(ran), delivery: "steer", ran }));
    queue = submission.catch(() => {});
    sent.push({ ran, submission });
    added();
  }

  function sendNow() {
    void queue
      .then(() => conversation.moveCommands())
      .then((moved) => {
        const notice = noticeOf(moved);
        if (notice) terminal.notice(notice);
      })
      .catch(() => {});
  }

  const channel = terminal.openSteering((text, mode) => {
    const line = shellLineIn(text);
    if (line !== undefined && beside) {
      if (line) beside.start(line);
      added();
      return;
    }
    const submission = queue.then(() => conversation.submit({ text, delivery: mode }));
    queue = submission.catch(() => {});
    sent.push({ text, submission });
    added();
  }, sendNow);

  function close() {
    isClosed = true;
    return channel.close();
  }

  async function settledAs({ text, ran, submission }: Sent): Promise<Settled> {
    try {
      const admitted = await submission;
      await interrupt.abortIfRequested();
      const settlement = await conversation.settled(admitted);
      if (ran && settlement.kind === "dropped") record(ran);
      return { ...settlement, text };
    } catch (error) {
      if (ran) record(ran);
      return { kind: "rejected", error, text };
    }
  }

  return {
    async adoptQueued() {
      const earlier = await conversation.queued();
      sent.unshift(...earlier.map(({ id, text }) => ({ text, submission: Promise.resolve(id) })));
    },
    async start(prompt?: string, ran?: Ran) {
      if (prompt !== undefined) {
        const submission = conversation.submit({ text: prompt, delivery: "prompt", ran });
        sent.unshift({ ran, submission });
        await submission;
      }
      started.resolve();
      listening = beside?.listen(tell);
    },
    close: () => void close(),
    async settle(waits?: (sent: Promise<void>) => Promise<Waited>) {
      const settled: Settled[] = [];
      for (;;) {
        while (settled.length < sent.length) {
          const next = await settledAs(sent[settled.length]!);
          if (next.kind !== "answered") close();
          settled.push(next);
        }
        if (channel.isDrafting()) {
          terminal.idle();
          await interrupt.onlyEnds(channel.draftClosed());
          continue;
        }
        const next = Promise.withResolvers<void>();
        added = next.resolve;
        if (beside && beside.count() > 0) {
          terminal.standBy(waitingFor(beside.count()));
          await interrupt.onlyEnds(Promise.race([beside.changed(), next.promise]));
          terminal.standBy(undefined);
          continue;
        }
        const waited = await waits?.(next.promise);
        if (waited !== "moreToSettle" && settled.length === sent.length && !beside?.count()) break;
      }
      close();
      await Promise.all(recorded);
      return settled;
    },
    handBack(settled: Settled[]) {
      const lost = sent.slice(settled.length).filter(({ text }) => text !== undefined && terminal.isQueued(text));
      const dropped = settled.filter((one) => one.kind === "rejected" || one.kind === "dropped");
      const unsent = [...dropped, ...lost].flatMap(({ text }) => (text === undefined ? [] : [text]));
      if (unsent.length > 0) terminal.notSent(unsent);
      const draft = close();
      const isCommand = shellLineIn(draft) !== undefined;
      const together = [...unsent, isCommand ? "" : draft].filter(Boolean);
      if (together.length > 0) terminal.giveBack(together.join("\n"));
      if (isCommand) terminal.giveBack(draft);
      const rejected = settled.find((one) => one.kind === "rejected");
      if (rejected) throw rejected.error;
    },
    [Symbol.dispose]() {
      listening?.[Symbol.dispose]();
      channel[Symbol.dispose]();
    },
  };
}
