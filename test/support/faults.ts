import { existsSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import type { Conversation } from "~/agent/conversation.ts";
import type { LocalOptions } from "~/agent/local-conversation.ts";
import type { Agent, AgentOptions } from "~/agent/open-agent.ts";

const fault = process.env.FAULT;

async function held(name: string) {
  await appendFile(`held-${name}`, "held\n");
  while (!existsSync(`free-${name}`)) await Bun.sleep(10);
}

export function slowOpen<Opened>(open: (options: AgentOptions, context: never) => Promise<Opened>) {
  return async (options: AgentOptions, context: never) => {
    if (fault === "open") await held("open");
    return open(options, context);
  };
}

export function faulty(local: (agent: Agent, options: LocalOptions) => Conversation) {
  return (agent: Agent, options: LocalOptions): Conversation => {
    const inner = local(agent, options);
    let marks = 0;
    return {
      ...inner,
      async markFigures() {
        if (fault === "mark" && ++marks === 2) await held("mark");
        await inner.markFigures();
      },
      async figures() {
        if (fault === "figures") throw new Error("no figures");
        return inner.figures();
      },
      abort: () => (fault === "abort" ? new Promise<void>(() => {}) : inner.abort()),
      async [Symbol.asyncDispose]() {
        if (fault === "dispose") await held("dispose");
        await inner[Symbol.asyncDispose]();
      },
    };
  };
}
