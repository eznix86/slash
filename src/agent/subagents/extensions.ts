import { defineExtension, type Extension, section } from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { type AgentToolOptions, agentTool } from "~/agent/subagents/agent-tool.ts";
import { ExploreTools } from "~/agent/subagents/explore-tools.ts";
import { instructionsFor, type Kind } from "~/agent/subagents/kinds.ts";

const AVAILABLE =
  "Delegation here means only the agent tool, with the kinds explore and worker: where instruction files name other " +
  "agents, models or sessions, use these or do the work yourself.";

const TOOLS = { explore: ExploreTools, worker: CodingTools } satisfies Record<Kind, Extension>;

function role(kind: Kind) {
  return defineExtension({
    name: `subagent-${kind}`,
    sections: [section("workspace", ({ agent }) => instructionsFor(kind, agent.cwd), { tag: false })],
  });
}

type SubagentOptions = Omit<AgentToolOptions, "extensionsFor"> & {
  workspace: Extension;
  web: Extension;
  machines: Extension;
  guards: Extension[];
  lookup?: Extension;
};

export function subagents({ workspace, web, machines, guards, lookup, ...options }: SubagentOptions) {
  const roles = { explore: role("explore"), worker: role("worker") } satisfies Record<Kind, Extension>;
  const tool = agentTool({
    ...options,
    extensionsFor: (kind) => {
      const looking = kind === "worker" && lookup ? [lookup] : [];
      return [TOOLS[kind], ...looking, web, machines, ...guards, workspace, roles[kind]];
    },
  });
  return {
    offered: defineExtension({
      name: "subagents",
      tools: [tool],
      sections: [section("subagents", () => AVAILABLE, { tag: false })],
    }),
    ownToSubagents: [ExploreTools, ...Object.values(roles)],
  };
}
