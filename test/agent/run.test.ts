import { expect, test } from "bun:test";
import type { Conversation } from "~/agent/conversation.ts";
import { answer, joinRun } from "~/agent/run.ts";
import type { Send } from "~/console/steering.ts";
import type { Terminal } from "~/console/terminal.ts";
import { abortOnCtrlC, Departed } from "~/support/interrupt.ts";

function stoppedElsewhere() {
  let typed: string | undefined;
  const named: string[][] = [];
  const terminal = new Proxy(
    {
      openSteering(send: Send) {
        const text = typed;
        if (text !== undefined) queueMicrotask(() => send(text, "steer"));
        return { isDrafting: () => false, draftClosed: async () => {}, close: () => "", [Symbol.dispose]() {} };
      },
      notSent: (texts: string[]) => named.push(texts),
    } as Record<string, unknown>,
    { get: (given, name: string) => given[name] ?? (() => {}) },
  ) as unknown as Terminal;
  let watches = 0;
  const conversation = {
    async watch() {
      if (++watches > 1) throw new Departed("Task 1 was stopped");
      const clock = { startedAt: 1, tokensBefore: { input: 0, output: 0 } };
      return { value: { entries: [], docs: {} }, clock, start() {}, stop: async () => {} };
    },
    submit: async ({ delivery }: { delivery: string }) => (delivery === "prompt" ? 1 : 2),
    settled: async (id: number) => (id === 1 ? { kind: "answered" } : { kind: "dropped", reason: "aborted" }),
    queued: async () => [{ id: 2, text: "queued" }],
    async waitUntilIdle() {},
    async runFailure() {},
  } as unknown as Conversation;
  return { terminal, conversation, named, type: (text: string) => void (typed = text) };
}

test("a message still queued when the task is stopped elsewhere is named as not sent", async () => {
  const { terminal, conversation, named, type } = stoppedElsewhere();
  type("later");
  await using interrupt = abortOnCtrlC(async () => {});
  await expect(answer({ conversation, terminal, ownPrompt: "go" }, interrupt)).rejects.toThrow("Task 1 was stopped");
  expect(named).toEqual([["later"]]);
});

test("a joined run names what was queued before the screen opened, when the task is stopped", async () => {
  const { terminal, conversation, named } = stoppedElsewhere();
  await using interrupt = abortOnCtrlC(async () => {});
  await expect(
    joinRun({ conversation, terminal, replay: { kind: "unprinted", recorded: [] } }, interrupt),
  ).rejects.toThrow("Task 1 was stopped");
  expect(named).toEqual([["queued"]]);
});
