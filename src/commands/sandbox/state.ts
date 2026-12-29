import { join } from "node:path";
import type { App } from "~/app.ts";
import { openAllowed } from "~/config/allowed.ts";
import { underHome } from "~/config/home.ts";
import { openLog } from "~/inspect/log.ts";
import { type BlockedEntry, type BlockedKind, blockedList } from "~/sandbox/blocked-list.ts";
import { type ListName, type Lists, readOwnRules, wrongRules } from "~/sandbox/own-rules.ts";
import { changeRules, type RuleChange } from "~/sandbox/rule-edit.ts";
import { RULES_FILE } from "~/sandbox/rule-files.ts";
import { rulesFor } from "~/sandbox/rules.ts";
import { toTurnOn } from "~/sandbox/default-mode.ts";
import { startFailure } from "~/sandbox/runtime.ts";
import { siteRuling } from "~/sandbox/sites.ts";
import { grantKey, type SandboxMode } from "~/sandbox/types.ts";
import type { Place } from "~/sessions/place.ts";

export type Where = "folder" | "all";

export type Rule = { list: ListName; written: string; where: Where };

export type Granted = { kind: "site" | "read" | "write"; value: string; key: string };

export type Blocked = BlockedEntry & { opens?: ListName; asks: boolean };

export type SandboxState = {
  mode: SandboxMode;
  blocked: Blocked[];
  rules: Rule[];
  granted: Granted[];
  writable: Record<Where, boolean>;
  warnings: string[];
  hint?: string;
};

const LISTS = ["allow", "deny", "write", "hide"] as const;

const GRANTED = ["site", "read", "write"] as const;

export function sandboxStore({ home, settings }: App, place: Place) {
  const files = {
    all: join(home.directory, RULES_FILE),
    folder: place.kind === "global" ? undefined : join(place.sessions, RULES_FILE),
  };
  const list = blockedList(place.sessions);
  const allowed = openAllowed(home.allowedFile, home.allowedLockFile);

  let failure: string | undefined;
  let checking: Promise<void> | undefined;

  async function check() {
    if ((await settings.optionOf("sandbox")) === "off") return;
    await (checking ??= startFailure().then((why) => void (failure = why)));
  }

  async function switchState() {
    const mode = await settings.optionOf("sandbox");
    const isUnchosen = (await settings.savedOption("sandbox")) === undefined;
    const hint = isUnchosen ? toTurnOn() : undefined;
    return { mode, hint, why: mode === "off" ? undefined : failure };
  }

  const writtenFor = ({ kind, place }: Pick<BlockedEntry, "kind" | "place">) =>
    kind === "connect" ? place : underHome(place);

  const rulesOf = (own: Lists, write: Lists["write"] = []) =>
    rulesFor({
      project: place.kind === "global" ? undefined : place.cwd,
      slashHome: home.directory,
      own: { write, hide: own.hide },
    });

  function canOpen(entry: BlockedEntry, lists: ListName, own: Lists) {
    const written = writtenFor(entry);
    const group = lists === "allow" ? "sites" : "files";
    if (wrongRules(JSON.stringify({ [group]: { [lists]: [written] } })) !== undefined) return false;
    if (lists === "allow") return canReach(entry.place, own);
    const rules = rulesOf(own, [{ value: entry.place, written, file: files.all }]);
    return rules.ignored.length === 0 && !rules.hidden.by(entry.place);
  }

  const canReach = (host: string, { deny }: Lists) => siteRuling({ allow: [], deny }, host).kind !== "denied";

  function canAsk({ kind, place }: BlockedEntry & { kind: Exclude<BlockedKind, "inspect"> }, own: Lists) {
    if (kind === "connect") return canReach(place, own);
    const rules = rulesOf(own);
    return rules.canAllow(place, kind) && !rules.hidden.by(place);
  }

  async function read(): Promise<SandboxState> {
    const own: Lists = { allow: [], deny: [], write: [], hide: [] };
    const rules: Rule[] = [];
    const warnings: string[] = [];
    const writable = { all: true, folder: files.folder !== undefined };
    for (const where of ["folder", "all"] as const) {
      const path = files[where];
      if (path === undefined) continue;
      const found = await readOwnRules([path]);
      if (found.kind === "broken") {
        writable[where] = false;
        warnings.push(found.say);
        continue;
      }
      for (const name of LISTS) {
        own[name].push(...found[name]);
        rules.push(...found[name].map(({ written }) => ({ list: name, written, where })));
      }
    }
    const { entries, damaged } = await list.load();
    if (damaged !== undefined) warnings.push(damaged);
    const kept = await allowed.load();
    if (kept.damaged !== undefined) warnings.push(`${kept.damaged} is damaged, so nothing in it counts`);
    const granted = kept.entries.flatMap(({ key }) =>
      GRANTED.flatMap((kind) => {
        const prefix = grantKey({ kind, value: "" });
        return key.startsWith(prefix) ? [{ kind, key, value: key.slice(prefix.length) }] : [];
      }),
    );
    const blocked = entries.map((entry): Blocked => {
      if (entry.kind === "inspect") return { ...entry, asks: false };
      const lists = ({ connect: "allow", write: "write", read: undefined } as const)[entry.kind];
      const opens = lists && canOpen(entry, lists, own) ? { opens: lists } : {};
      return { ...entry, ...opens, asks: canAsk({ ...entry, kind: entry.kind }, own) };
    });
    const { mode, hint, why } = await switchState();
    if (why !== undefined) warnings.unshift(why);
    return { mode, blocked, rules, granted, writable, warnings, hint };
  }

  function change(kind: RuleChange["kind"], { list: name, written, where }: Rule) {
    const path = files[where];
    if (path === undefined) throw new Error("This conversation has no folder for a rule");
    return { kind, path, list: name, written } satisfies RuleChange;
  }

  const write = (...changes: RuleChange[]) => changeRules(home.directory, changes);

  async function ruleFor(entry: Blocked, name: ListName, where: Where) {
    await write(change("add", { list: name, written: writtenFor(entry), where }));
    await list.forget(entry);
  }

  return {
    check,
    read,
    allow: (entry: Blocked, where: Where) => ruleFor(entry, entry.opens!, where),
    deny: (entry: Blocked) => ruleFor(entry, entry.kind === "connect" ? "deny" : "hide", "all"),
    forget: (entry: Blocked) => list.forget(entry),
    async accept(entry: Blocked) {
      await openLog(home.directory).accepted([entry.candidate!]);
      await list.forget(entry);
    },
    move: (rule: Rule, where: Where) => write(change("add", { ...rule, where }), change("remove", rule)),
    remove: (rule: Rule) => write(change("remove", rule)),
    revoke: ({ key }: Granted) => allowed.remove(key),
    setMode: (mode: SandboxMode) => settings.saveOption("sandbox", mode),
  };
}

export type SandboxStore = ReturnType<typeof sandboxStore>;
