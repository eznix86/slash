import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { type HookApi, type Harness, LiveDoc, recordUsage, type ToolExecutionResult } from "@earendil-works/pi-durable";
import { withCopy } from "~/agent/questions/checked-copy.ts";
import { replyKey } from "~/agent/questions/desk.ts";
import { inspectLimits } from "~/agent/questions/inspect-limits.ts";
import { allowedSites, reasonFor, type Wanted } from "~/agent/questions/site-question.ts";
import type { OwnLimits } from "~/agent/own-limits.ts";
import type { Network } from "~/agent/web/network.ts";
import {
  afterInstall,
  CAN_DIFFER,
  cannotInspect,
  type Inspecting,
  named,
  type Noun,
  reportNotes,
  rowOf,
  toldAgent,
} from "~/agent/questions/inspection-words.ts";
import { broughtIn, onlyInstalls } from "~/inspect/brought-in.ts";
import type { Install, Manager } from "~/inspect/install.ts";
import { inspect } from "~/inspect/inspect.ts";
import { lockedKeys } from "~/inspect/locked-keys.ts";
import { openLog } from "~/inspect/log.ts";
import { isUnchanged, type Source, sourcesOf, sourced } from "~/inspect/sources.ts";
import { projectOf } from "~/inspect/tree.ts";
import type { Finding, InspectContext, Inspection, Progress, Verdict } from "~/inspect/types.ts";
import type { InspectorChoice } from "~/models/inspect-models.ts";
import type { Block } from "~/sandbox/blocked-list.ts";
import { grantKey } from "~/sandbox/types.ts";
import { messageOf } from "~/support/message-of.ts";
import { isRecord } from "~/support/guards.ts";

export type InspectGuard = {
  home: string;
  isOn: () => Promise<boolean>;
  inspector: () => Promise<InspectorChoice>;
  from?: Pick<InspectContext, "registry" | "reports" | "network">;
};

export type NoteUnrun = (block: Omit<Block, "task">) => Promise<void>;

export type Handed = { before: Snapshot[]; shown: string[]; sites?: string[] };

export type Held = {
  kind: Verdict | "unknown";
  tool?: string;
  findings: Finding[];
  verb: "Install" | "Run";
  isAlone: boolean;
  runs?: string;
  row?: string;
  notes: string[];
  wanted?: Wanted;
};

type Snapshot = { folder: string; manager: Manager; keys: string[] };

type Memo = { held: Held | null; before: Snapshot[]; sources: Source[] };

const INSPECTION = "slash.inspection";
const HANDED = `${INSPECTION}.handed`;

type Asking = Pick<HookApi, "models" | "conversationId" | "taskId">;

type Options = {
  guard: InspectGuard | undefined;
  harness: () => Harness;
  warn: (message: string) => void;
  limits?: OwnLimits;
  network?: Network;
  noteUnrun?: NoteUnrun;
  granted?: (context: Context) => Promise<string[]>;
};

const isNpm = (install: Install) => install.kind === "npm";

const nounOf = (installs: Install[]): Noun =>
  installs.every((install) => install.kind === "script") ? "script" : "package";

function snapshots(installs: Install[]): Snapshot[] {
  return installs.filter(isNpm).flatMap(({ action, isGlobal, folder, manager }) => {
    if (action === "run" || isGlobal) return [];
    const project = projectOf(folder);
    return [{ folder: project, manager, keys: lockedKeys(project) }];
  });
}

function runsInstead(command: string, installs: Install[], inspection: Inspection) {
  if (!("asRead" in inspection) || !inspection.asRead) return undefined;
  const addresses = installs.flatMap((one) =>
    one.kind === "script" && one.from.kind === "address" ? [one.from.url] : [],
  );
  const [url, ...others] = addresses;
  return url && others.length === 0 ? withCopy(command, url, inspection.asRead.path) : undefined;
}

function heldOf(command: string, cwd: string, installs: Install[], inspection: Inspection): Held | null {
  if (inspection.kind === "nothing") return null;
  if (inspection.kind === "unknown") {
    const { tool } = inspection;
    return { kind: "unknown", tool, findings: [], verb: "Install", isAlone: false, notes: [] };
  }
  const findings = inspection.kind === "safe" ? [] : inspection.findings;
  const runs = runsInstead(command, installs, inspection);
  const isDownload = installs.some((one) => one.kind === "script" && one.from.kind === "address");
  const differs = isDownload && !runs ? [CAN_DIFFER] : [];
  const isInstall = installs.some((one) => one.kind === "npm" && one.action !== "run");
  return {
    kind: inspection.kind,
    findings,
    verb: isInstall ? "Install" : "Run",
    isAlone: inspection.kind === "safe" && onlyInstalls(command, cwd),
    runs,
    row: rowOf(inspection, nounOf(installs)),
    notes: [...differs, ...(findings.length > 0 ? reportNotes(inspection.isReportMissing) : [])],
  };
}

export function createInspections({ guard, harness, warn, limits, network, granted, noteUnrun }: Options) {
  const show = (api: Asking, inspecting: Inspecting | undefined) =>
    harness().commit(async (tx) => {
      const { tools } = await tx.doc(LiveDoc, api.conversationId);
      const slot = tools?.find((one) => one.taskId === api.taskId);
      if (slot && inspecting) slot.details = { inspecting };
      else if (slot) delete slot.details;
    }, BACKGROUND_CONTEXT);

  function progressOf(api: Asking, noun: Noun) {
    let latest: Inspecting | undefined;
    let writing: Promise<void> | undefined;
    async function write() {
      while (latest) {
        const next = latest;
        latest = undefined;
        await show(api, next);
      }
      writing = undefined;
    }
    return {
      report({ done, total }: Progress) {
        latest = { done, total, noun };
        writing ??= write();
      },
      async end() {
        await writing;
        await show(api, undefined);
      },
    };
  }

  type Within = { only?: Set<string>; sites: string[]; wants?: (host: string) => void };

  async function inspected(command: string, cwd: string, api: Asking, context: Context, within: Within) {
    const { only, sites, wants } = within;
    const allowed = async () => [
      ...((await granted?.(context)) ?? []),
      ...sites.map((value) => grantKey({ kind: "site", value })),
    ];
    const progress = progressOf(api, nounOf(broughtIn(command, cwd)));
    try {
      return await inspect(command, cwd, {
        limits: await inspectLimits(limits, { granted: allowed, wants }),
        network,
        home: guard!.home,
        inspector: guard!.inspector,
        ...guard!.from,
        models: api.models,
        spent: (model, usage) =>
          harness().commit((tx) => recordUsage(tx, api.conversationId, "models", model, usage), BACKGROUND_CONTEXT),
        signal: context.abortSignal,
        only,
        progress: progress.report,
      });
    } finally {
      await progress.end();
    }
  }

  const nameOf = (index: number) => (index === 0 ? INSPECTION : `${INSPECTION}.${index}`);

  async function latest(api: Pick<HookApi, "memo">, context: Context) {
    let index = 0;
    let memo: Memo | undefined;
    for (;;) {
      const next = await api.memo<Memo>(nameOf(index), context);
      if (!next) return { memo, index };
      memo = next;
      index++;
    }
  }

  const askedOf = (index: number) => `${INSPECTION}.asked.${index - 1}`;

  type Looked = { canAsk: boolean; sites: string[] };

  async function look(command: string, cwd: string, api: HookApi, context: Context, { canAsk, sites }: Looked) {
    const { memo, index } = await latest(api, context);
    const isOpen = canAsk && memo?.held?.wanted !== undefined;
    if (memo && !isOpen && (await isUnchanged(memo.sources))) return memo.held ?? undefined;
    if (!memo && (!guard || broughtIn(command, cwd).length === 0 || !(await guard.isOn()))) return undefined;
    const installs = broughtIn(command, cwd);
    const before = snapshots(installs);
    const sources = await sourcesOf(installs);
    let host: string | undefined;
    const inspection = await inspected(command, cwd, api, context, { sites, wants: (one) => (host ??= one) });
    const found = heldOf(command, cwd, installs, inspection);
    const held = found && host !== undefined ? { ...found, wanted: { host, reason: reasonFor(installs) } } : found;
    if (canAsk && held?.wanted) return held;
    const copies = held?.runs && "asRead" in inspection && inspection.asRead ? [inspection.asRead.path] : [];
    const kept = JSON.parse(
      JSON.stringify({ held, before, sources: [...sources, ...(await sourced(copies))] }),
    ) as Memo;
    return (await api.memo<Memo>(nameOf(index), kept, context)).held ?? undefined;
  }

  async function recall(api: HookApi, context: Context) {
    return (await latest(api, context)).memo?.held ?? undefined;
  }

  const wakeKey = async (api: HookApi, context: Context) =>
    replyKey(Math.max(0, (await latest(api, context)).index - 1));

  async function isCurrent(api: HookApi, context: Context) {
    const { memo } = await latest(api, context);
    return !memo || isUnchanged(memo.sources);
  }

  async function markAsked(api: HookApi, context: Context) {
    const { index } = await latest(api, context);
    if (index > 0) await api.memo(askedOf(index), true, context);
  }

  async function isAsked(api: Pick<HookApi, "memo">, context: Context) {
    const { index } = await latest(api, context);
    return index > 0 && (await api.memo<boolean>(askedOf(index), context)) === true;
  }

  async function accept({ kind, findings }: Held) {
    if (kind !== "unsure") return;
    await openLog(guard!.home).accepted(findings.flatMap(({ candidate }) => candidate ?? []));
  }

  async function noted({ kind, tool, findings }: Held, command: string) {
    if (tool !== undefined) {
      warn(`Not run. ${cannotInspect(tool)}`);
      await note({ kind: "inspect", place: tool, command, finding: cannotInspect(tool) });
      return;
    }
    warn(`Not run. ${toldAgent(findings.slice(0, 1))}`);
    const verdict = kind === "unsafe" ? kind : "unsure";
    for (const { name, finding, candidate } of findings) {
      await note({ kind: "inspect", place: named(name), command, finding, verdict, candidate });
    }
  }

  const notedSite = (host: string, command: string) => note({ kind: "connect", place: host, command });

  async function note(block: Omit<Block, "task">) {
    try {
      await noteUnrun?.(block);
    } catch (error) {
      warn(messageOf(error));
    }
  }

  const shownBy = async (held: Held | null, api: Pick<HookApi, "memo">, context: Context) =>
    (await isAsked(api, context)) ? (held?.findings.map((one) => one.name) ?? []) : [];

  async function installedSince({ before, sites = [] }: Handed, api: Asking, context: Context) {
    const findings: Finding[] = [];
    for (const { folder, manager, keys } of before) {
      const added = new Set(lockedKeys(folder)).difference(new Set(keys));
      if (added.size === 0) continue;
      const command = manager === "npm" ? "npm ci" : `${manager} install --frozen-lockfile`;
      const found = await inspected(command, folder, api, context, { only: added, sites });
      if (found.kind === "unsafe" || found.kind === "unsure") findings.push(...found.findings);
    }
    return findings;
  }

  async function newSince(handed: Handed, api: Asking, context: Context) {
    const since = await installedSince(handed, api, context);
    const findings = since.filter((one) => !handed.shown.includes(one.name));
    if (findings.length > 0) warn(`Installed, and not found safe. ${toldAgent(findings.slice(0, 1))}`);
    return findings;
  }

  async function handedOf({ before, held }: Memo, api: Pick<HookApi, "memo">, context: Context): Promise<Handed> {
    const sites = await allowedSites(api, context);
    return { before, shown: await shownBy(held, api, context), ...(sites.length > 0 && { sites }) };
  }

  async function handOver(api: Pick<HookApi, "memo">, context: Context) {
    const { memo } = await latest(api, context);
    return memo && memo.before.length > 0 ? handedOf(memo, api, context) : undefined;
  }

  const markHanded = async (api: Pick<HookApi, "memo">, context: Context) =>
    void (await api.memo(HANDED, true, context));

  async function ended(handed: Handed, api: Asking, context: Context) {
    const findings = await newSince(handed, api, context);
    return findings.length > 0 ? afterInstall(findings) : undefined;
  }

  async function after(result: ToolExecutionResult, didRun: boolean, api: HookApi, context: Context) {
    const { memo } = await latest(api, context);
    if (!memo) return undefined;
    const isRunHere = didRun && (await api.memo<boolean>(HANDED, context)) !== true;
    const handed = await handedOf(memo, api, context);
    const findings = isRunHere ? await newSince(handed, api, context) : [];
    const row = memo.held?.row;
    if (!row && findings.length === 0) return undefined;
    const details = isRecord(result.details) ? result.details : {};
    const marked = { ...result, details: { ...details, ...(row ? { inspected: row } : {}) } };
    if (findings.length === 0) return marked;
    const told = { code: "inspected", severity: "warn" as const, message: afterInstall(findings) };
    return { ...marked, diagnostics: [...(result.diagnostics ?? []), told] };
  }

  return {
    look,
    notedSite,
    recall,
    wakeKey,
    isCurrent,
    markAsked,
    isAsked,
    accept,
    noted,
    after,
    handOver,
    markHanded,
    ended,
  };
}

export type Inspections = ReturnType<typeof createInspections>;
