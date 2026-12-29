import { basename } from "node:path";
import type { Blocked, Granted, Rule, SandboxState, SandboxStore, Where } from "~/commands/sandbox/state.ts";
import { underHome } from "~/config/home.ts";
import type { SandboxKey, SandboxRow } from "~/console/prompts/sandbox-list.ts";
import { counted } from "~/support/counted.ts";
import type { SandboxMode } from "~/sandbox/types.ts";

export type Offered = SandboxRow & {
  run: Partial<Record<SandboxKey, { does: () => Promise<unknown>; said?: string }>>;
};

type Choice = { label: string; does: () => Promise<unknown>; said?: string };

type Given = { store: SandboxStore; state: SandboxState; folder: string; now: number };

const MODE_WORDS = { on: "on", background: "background jobs only", off: "off" } satisfies Record<SandboxMode, string>;

const NEXT_MODE = { on: "background", background: "off", off: "on" } satisfies Record<SandboxMode, SandboxMode>;

export const WHERE_WORDS = { folder: "this folder", all: "everywhere" } satisfies Record<Where, string>;

export const RULE_WORDS = {
  allow: "allowed",
  deny: "denied",
  write: "can write",
  hide: "hidden",
} satisfies Record<Rule["list"], string>;

export const GRANT_WORDS = {
  site: RULE_WORDS.allow,
  read: "can read",
  write: RULE_WORDS.write,
} satisfies Record<Granted["kind"], string>;

export const BLOCKED = "Blocked, waiting for you";

const offered = (row: Omit<SandboxRow, "keys">, choices: Partial<Record<SandboxKey, Choice>>): Offered => ({
  ...row,
  keys: Object.fromEntries(Object.entries(choices).map(([key, { label }]) => [key, label])),
  run: choices,
});

export function ago(from: number, now: number) {
  const minutes = Math.floor((now - from) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

function switchRow({ store, state }: Given) {
  const hasRules = state.rules.length + state.granted.length > 0;
  const under = state.hint ?? (state.mode === "off" && hasRules ? "no effect while the sandbox is off" : undefined);
  const does = () => store.setMode(NEXT_MODE[state.mode]);
  const row = { id: "switch", name: "Sandbox", status: MODE_WORDS[state.mode], under };
  return offered(row, { enter: { label: "change", does } });
}

const fromOf = ({ task }: Blocked, folder: string) => (task === undefined ? basename(folder) : `task ${task}`);

const timesOf = ({ count }: Blocked) => (count === 1 ? "once" : counted(count, "time"));

function inspectedRow(entry: Blocked, { store, folder, now }: Given) {
  const isAcceptable = entry.verdict === "unsure" && entry.candidate !== undefined;
  const elsewhere = entry.verdict === "unsafe" ? "run it where you can answer" : undefined;
  const row = {
    id: `blocked ${entry.kind} ${entry.place}`,
    group: BLOCKED,
    name: entry.place,
    status: `${entry.kind} · ${timesOf(entry)}`,
    note: [entry.finding, elsewhere].filter(Boolean).join(" · "),
    under: `${fromOf(entry, folder)} · ${ago(entry.last, now)} · ${entry.command}`,
  };
  const accept = {
    label: "allow this version",
    does: () => store.accept(entry),
    said: `Allowed ${entry.place}`,
  };
  return offered(row, {
    ...(isAcceptable && { y: accept }),
    x: { label: "forget", does: () => store.forget(entry) },
  });
}

function blockedRow(entry: Blocked, given: Given) {
  if (entry.kind === "inspect") return inspectedRow(entry, given);
  const { store, state, folder, now } = given;
  const place = entry.kind === "connect" ? entry.place : underHome(entry.place);
  const often = timesOf(entry);
  const shut = entry.asks ? "asks when you are there" : "always shut";
  const notes = [
    entry.isFolder && "whole folder",
    entry.unchecked && "named by the command, not checked",
    !entry.opens && shut,
  ].filter(Boolean);
  const command = entry.among === undefined ? entry.command : `one of ${entry.among} commands`;
  const denies = entry.kind === "connect" ? "deny" : "hide";
  const denied =
    entry.kind === "connect"
      ? `Denied ${place} everywhere`
      : `Hidden everywhere: ${place}. The agent cannot read it either`;
  const from = fromOf(entry, folder);
  const allow = (where: Where) => ({
    label: WHERE_WORDS[where],
    does: () => store.allow(entry, where),
    said: `Allowed ${place} ${where === "all" ? "everywhere" : "in this folder"}`,
  });
  const row = {
    id: `blocked ${entry.kind} ${entry.place}`,
    group: BLOCKED,
    name: place,
    status: `${entry.kind} · ${often}`,
    note: notes.length > 0 ? notes.join(" · ") : undefined,
    under: `${from} · ${ago(entry.last, now)} · ${command}`,
    ...(entry.unchecked && { twice: ["f", "g"] as const }),
  };
  const deny = { label: denies, does: () => store.deny(entry), said: denied };
  return offered(row, {
    ...(entry.opens && state.writable.folder && { f: allow("folder") }),
    ...(entry.opens && state.writable.all && { g: allow("all") }),
    ...(state.writable.all && { d: deny }),
    x: { label: "forget", does: () => store.forget(entry) },
  });
}

function ruleRow(rule: Rule, { store, state }: Given) {
  const move = (where: Where) => ({
    label: WHERE_WORDS[where],
    does: () => store.move(rule, where),
    said: `Moved ${rule.written} to ${WHERE_WORDS[where]}`,
  });
  const row = {
    id: `rule ${rule.where} ${rule.list} ${rule.written}`,
    group: rule.list === "allow" || rule.list === "deny" ? "Sites" : "Files",
    name: rule.written,
    status: `${RULE_WORDS[rule.list]} · ${WHERE_WORDS[rule.where]}`,
    twice: ["x"] as const,
  };
  const other = rule.where === "folder" ? "all" : "folder";
  return offered(row, {
    ...(state.writable[other] && { [other === "all" ? "g" : "f"]: move(other) }),
    x: { label: "twice removes", does: () => store.remove(rule), said: `Removed ${rule.written}` },
  });
}

function grantedRow(granted: Granted, { store }: Given) {
  const name = granted.kind === "site" ? granted.value : underHome(granted.value);
  const row = {
    id: `granted ${granted.key}`,
    group: granted.kind === "site" ? "Sites" : "Files",
    name,
    status: `${GRANT_WORDS[granted.kind]} · ${WHERE_WORDS.all}`,
    twice: ["x"] as const,
  };
  return offered(row, { x: { label: "twice removes", does: () => store.revoke(granted), said: `Removed ${name}` } });
}

export function sandboxRows(given: Given): Offered[] {
  const { state } = given;
  const rules = [
    ...state.rules.map((rule) => ruleRow(rule, given)),
    ...state.granted.map((granted) => grantedRow(granted, given)),
  ];
  return [
    switchRow(given),
    ...state.blocked.map((entry) => blockedRow(entry, given)),
    ...rules.filter((row) => row.group === "Sites"),
    ...rules.filter((row) => row.group === "Files"),
  ];
}
