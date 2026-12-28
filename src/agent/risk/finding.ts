import type { Grant } from "~/agent/risk/grant.ts";
import type { Folders } from "~/agent/risk/place.ts";
import type { RULES } from "~/agent/risk/rules.ts";
import type { ProductionReach } from "~/machines/production.ts";
import type { Found } from "~/machines/scripts.ts";
import type { Machine } from "~/machines/store.ts";

export type Workspace = {
  folder: string;
  place: (path: string) => string;
  look: (paths: string[]) => Promise<readonly Found[] | undefined>;
};

export type Finding = {
  rule: keyof typeof RULES | "unreadable" | "reachesProduction" | "judged" | "slashTerminal" | "outsideSandbox";
  says: string;
  grant?: Grant;
  folder?: string;
};

export type Judged = { findings: Finding[]; creates: string[] };

export type ToolUse = { name: string; arguments: Record<string, unknown> };

export type Place = Folders & { machine?: Machine; reach?: ProductionReach; workspace?: Workspace };
