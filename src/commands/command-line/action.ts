import type { MACHINE_VERBS, SettingWords } from "~/commands/command-line/words.ts";
import type { SessionPick } from "~/sessions/choose-session.ts";
import type { PlaceKind } from "~/sessions/place.ts";
import type { Change } from "~/todos/list.ts";

export type RunOptions = { place: PlaceKind; session: SessionPick; requestedModel?: string };

export type Action =
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "providers" }
  | { kind: "setup" }
  | { kind: "models" }
  | { kind: "update" }
  | { kind: "compact"; place: PlaceKind }
  | { kind: "settings"; setting?: SettingWords; place?: "global" }
  | { kind: "sandbox"; place: PlaceKind; atBlocked: boolean }
  | { kind: "sessions"; place: PlaceKind }
  | { kind: "history"; place: PlaceKind }
  | { kind: "todos"; place: PlaceKind; change?: Change }
  | { kind: "memory"; place: PlaceKind }
  | { kind: "usage"; place: PlaceKind }
  | { kind: "deleteSession"; place: PlaceKind; id: string }
  | { kind: "tasks" }
  | { kind: "cron" }
  | { kind: "machines"; change?: { verb: (typeof MACHINE_VERBS)[number]; name: string } }
  | { kind: "undo"; place: PlaceKind; direction: "undo" | "back"; isConfirmed: boolean; past: number }
  | { kind: "removeSchedule"; id: string }
  | { kind: "readTask"; id: number }
  | { kind: "stopTask"; id: number }
  | { kind: "background"; prompt: string; place: PlaceKind; requestedModel?: string }
  | ({ kind: "prompt"; prompt: string; once?: boolean } & RunOptions)
  | ({ kind: "chat"; prompt?: string; command?: string } & RunOptions)
  | ({ kind: "shell"; command: string; quotedLine?: string } & RunOptions)
  | { kind: "misused"; reason?: string };
