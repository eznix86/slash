import { expect, test } from "bun:test";
import { systemClock } from "~/support/clock.ts";
import type { Conversation, Message } from "~/agent/conversation.ts";
import { answerInTerminal } from "~/commands/run/answer-in-terminal.ts";
import type { Opened } from "~/commands/run/opened.ts";
import type { Terminal } from "~/console/terminal.ts";
import type { Ran } from "~/support/user-command.ts";

const ran: Ran = { id: "a", command: "true", end: { kind: "exited", code: 0 }, milliseconds: 1, output: "" };
const nothing = () => ({ [Symbol.dispose]() {} });

async function sentBy(applyThinking: () => Promise<void>, submit: (message: Message) => Promise<number>) {
  const messages: Message[] = [];
  const channel = { isDrafting: () => false, draftClosed: async () => {}, close: () => "", ...nothing() };
  const terminal = {
    ...Object.fromEntries(
      [
        "countRun",
        "standBy",
        "interrupt",
        "notSent",
        "startRun",
        "working",
        "idle",
        "rest",
        "endMessage",
        "showQueued",
      ].map((name) => [name, () => {}]),
    ),
    watchKeys: nothing,
    onStopPress: nothing,
    ignoreStops() {},
    openSteering: () => channel,
    applyThinking,
  };
  const view = { entries: [], docs: {} };
  const clock = { startedAt: 0, tokensBefore: { input: 0, output: 0 } };
  const conversation = {
    markFigures: async () => {},
    watch: async () => ({ value: view, clock, start() {}, stop: async () => {} }),
    abort: async () => {},
    stopJobs: async () => [],
    submit: async (message: Message) => {
      messages.push(message);
      return submit(message);
    },
  } as unknown as Conversation;
  const opened = { kind: "local", conversation } as unknown as Opened;
  const options = { prompt: "report", ran, typeAhead: "kept" as const, clock: systemClock, alert: async () => {} };
  await expect(answerInTerminal(opened, terminal as unknown as Terminal, options)).rejects.toThrow();
  return messages.map(({ delivery }) => delivery);
}

test("a result is recorded when ctrl+c comes before it is sent", async () => {
  const interrupt = async () => {
    process.kill(process.pid, "SIGINT");
    await Bun.sleep(20);
  };
  expect(await sentBy(interrupt, async () => 1)).toEqual(["record"]);
});

test("a result whose sending fails is recorded", async () => {
  const submit = async ({ delivery }: Message) => {
    if (delivery === "record") return 1;
    throw new Error("disk full");
  };
  expect(await sentBy(async () => {}, submit)).toEqual(["prompt", "record"]);
});
