import { expect, test } from "bun:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { ToolTask } from "@earendil-works/pi-durable";
import type { HooksOf } from "@earendil-works/pi-durable";
import { addressingHooks } from "~/agent/machines/addressing.ts";
import { machinesFrom } from "~/agent/machines/open-machines.ts";

const machines = machinesFrom([{ host: "alpha", name: "one" }]);

async function admitted(call: object, current: { name: string; host: string } | null) {
  const [, tool] = addressingHooks(machines, true);
  const { beforeTool } = tool!.handlers as Partial<HooksOf<typeof ToolTask>>;
  const api = { conversationId: 1, snapshot: async () => ({ machine: current }) };
  return beforeTool!({ type: "toolCall", id: "1", name: "bash", ...call } as never, api as never, context);
}

const current = { name: "one", host: "alpha" };
const unsettled = { block: "The machine of this call is not settled, so it did not run. Make the call again." };

test("a call that was never addressed does not run while a machine is current", async () => {
  expect(await admitted({ arguments: { command: "ls" } }, current)).toEqual(unsettled);
});

test("a call recorded before machines were addressed still runs on a session without a current one", async () => {
  expect(await admitted({ arguments: { command: "ls", machine: "one" } }, null)).toBeUndefined();
});

test.each([
  ["named, with no machine left", { kind: "named" }, {}],
  ["for this computer, with a machine", { kind: "here" }, { machine: "one" }],
])("a call decided as %s does not run", async (_name, addressed, args) => {
  expect(await admitted({ addressed, arguments: { command: "ls", ...args } }, null)).toEqual(unsettled);
});
