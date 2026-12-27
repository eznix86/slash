import { expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { Harness } from "@earendil-works/pi-durable";
import { machinesFrom } from "~/agent/machines/open-machines.ts";
import { type AgentOptions, openAgent } from "~/agent/open-agent.ts";
import { fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

async function failingOpen(check: (elsewhere: AgentOptions) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "slash-failed-open-"));
  const { models } = fauxModels({ id: "model" });
  try {
    const first = await openAgent(fauxAgentOptions(directory, models), context);
    await first[Symbol.asyncDispose]();
    await check(fauxAgentOptions(directory, models, join(directory, "elsewhere")));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("a failed open keeps its error when the close fails too", () =>
  failingOpen(async (elsewhere) => {
    let closes = 0;
    const open = Harness.open;
    using _opening = spyOn(Harness, "open").mockImplementation(async (...asked) => {
      const harness = await open.apply(Harness, asked);
      const close = harness.close.bind(harness);
      harness.close = async (closing) => {
        await close(closing);
        closes++;
        throw new Error("close failed");
      };
      return harness;
    });

    await expect(openAgent(elsewhere, context)).rejects.toThrow("belongs to");
    expect(closes).toBe(1);
  }));

test("a failed open closes the machines", () =>
  failingOpen(async (elsewhere) => {
    const machines = machinesFrom([]);
    using closing = spyOn(machines, "close");

    await expect(openAgent({ ...elsewhere, machines }, context)).rejects.toThrow("belongs to");

    expect(closing).toHaveBeenCalledTimes(1);
  }));
