import { expect, test } from "bun:test";
import type { Conversation } from "~/agent/conversation.ts";
import type { Beside } from "~/agent/shell/beside.ts";
import { openSteeredRun } from "~/agent/steered-run.ts";
import type { Terminal } from "~/console/terminal.ts";
import type { Send } from "~/console/steering.ts";
import { abortOnCtrlC } from "~/support/interrupt.ts";
import type { Ran } from "~/support/user-command.ts";

test("a message that cannot be submitted is named and given back, with those after it and the draft", async () => {
  const named: string[][] = [];
  const given: string[] = [];
  let send: Send = () => {};
  const terminal = {
    openSteering(next: Send) {
      send = next;
      return { isDrafting: () => false, draftClosed: async () => {}, close: () => "draft", [Symbol.dispose]() {} };
    },
    idle() {},
    notSent: (texts: string[]) => named.push(texts),
    giveBack: (text: string) => given.push(text),
  } as unknown as Terminal;
  const conversation = {
    submit: async () => {
      throw new Error("disk full");
    },
  } as unknown as Conversation;
  await using interrupt = abortOnCtrlC(async () => {});
  using steered = openSteeredRun({ conversation, terminal, interrupt });

  send("first", "steer");
  send("second", "followUp");
  await steered.start();
  const settled = await steered.settle();

  expect(() => steered.handBack(settled)).toThrow("disk full");
  expect(named).toEqual([["first", "second"]]);
  expect(given).toEqual(["first\nsecond\ndraft"]);
});

test("nothing is taken for the run while the results of stopped commands are still recorded", async () => {
  const recorded = Promise.withResolvers<number>();
  let isOpen = true;
  const terminal = {
    openSteering: () => ({
      isDrafting: () => false,
      draftClosed: async () => {},
      close: () => ((isOpen = false), ""),
      [Symbol.dispose]() {},
    }),
  } as unknown as Terminal;
  const conversation = { submit: () => recorded.promise } as unknown as Conversation;
  const stopped = { id: "a", command: "x", end: { kind: "stopped" }, milliseconds: 1, output: "" } as const;
  const beside = { listen: (tell: (ran: Ran) => void) => (tell(stopped), { [Symbol.dispose]() {} }), count: () => 0 };
  await using interrupt = abortOnCtrlC(async () => {});
  using steered = openSteeredRun({ conversation, terminal, interrupt, beside: beside as unknown as Beside });

  await steered.start();
  const settling = steered.settle();
  await Bun.sleep(10);

  expect(isOpen).toBe(false);
  recorded.resolve(1);
  await settling;
});
