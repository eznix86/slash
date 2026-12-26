import { database } from "~/agent/risk/database.ts";
import { deletions } from "~/agent/risk/deletes.ts";
import { remoteScript } from "~/agent/risk/downloads.ts";
import { discards, pushes, rewrites } from "~/agent/risk/git.ts";
import { infrastructure } from "~/agent/risk/infrastructure.ts";
import type { Invocation } from "~/agent/risk/invocations.ts";
import { outside } from "~/agent/risk/outside.ts";
import { overwrites } from "~/agent/risk/overwrites.ts";
import type { Folders } from "~/agent/risk/place.ts";
import { publishes } from "~/agent/risk/publishes.ts";
import { stops } from "~/agent/risk/stops.ts";

export type Rule = {
  says: string;
  matches: (invocation: Invocation, folders: Folders) => boolean | Promise<boolean>;
};

export const RULES = {
  deletes: { says: "deletes files that git cannot bring back", matches: deletions },
  overwrites: { says: "writes over a file that git cannot bring back", matches: overwrites },
  pushes: { says: "pushes to a remote", matches: pushes },
  discards: { says: "throws away work that is not committed", matches: discards },
  rewrites: { says: "deletes a branch or tag, or rewrites git history", matches: rewrites },
  outside: { says: "changes things outside this folder", matches: outside },
  sudo: { says: "runs with sudo", matches: ({ isSudo }) => isSudo },
  stops: { says: "stops programs that this conversation did not start", matches: stops },
  remoteScript: { says: "runs a script straight from the internet", matches: remoteScript },
  publishes: { says: "publishes, releases or deploys", matches: publishes },
  database: { says: "drops or wipes a database", matches: database },
  infrastructure: { says: "changes infrastructure, or touches production", matches: infrastructure },
} satisfies Record<string, Rule>;

export const unreadableSays = (cause: string) => `cannot be read for sure (${cause}), and looks risky`;

export const brokenReading = () => ({
  rule: "unreadable" as const,
  says: unreadableSays("it broke the reader"),
});

export const RISKY_WORD =
  /\b(rm|rmdir|push|sudo|kill|pkill|reset|clean|deploy|publish|release|delete|destroy|apply|drop|shred)\b/i;
