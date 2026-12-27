import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxProvider, type FauxModelDefinition } from "@earendil-works/pi-ai/providers/faux";
import { localConversation } from "~/agent/local-conversation.ts";
import type { AgentOptions, Agent } from "~/agent/open-agent.ts";
import { patientForCard } from "~test/support/card-clock.ts";
import { openTodoList } from "~/todos/store.ts";

export function fauxModels(...definitions: FauxModelDefinition[]) {
  const faux = fauxProvider({ provider: "faux", models: definitions });
  const models = createModels();
  models.setProvider(faux.provider);
  return { faux, models };
}

export function fauxAgentOptions(directory: string, models: AgentOptions["models"], cwd = directory) {
  return {
    session: join(directory, "session"),
    followsCwd: false,
    clock: patientForCard(),
    todos: openTodoList(directory),
    cwd,
    models,
    model: { provider: "faux", modelId: "model" },
    homeInstructions: join(cwd, "AGENTS.md"),
    warn: () => {},
  } satisfies AgentOptions;
}

export const conversationWith = (agent: Agent, contextWindow = 200_000) =>
  localConversation(agent, { contextWindow, think: () => {}, warn: () => {} });
