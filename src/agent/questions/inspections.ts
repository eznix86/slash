import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { type HookApi, type Harness, LiveDoc, recordUsage, type ToolExecutionResult } from "@earendil-works/pi-durable";
import { withCopy } from "~/agent/questions/checked-copy.ts";
import {
  afterInstall,
  CAN_DIFFER,
  type Inspecting,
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
import { projectOf } from "~/inspect/tree.ts";
import type { Finding, InspectContext, Inspection, Progress, Verdict } from "~/inspect/types.ts";
import type { InspectorChoice } from "~/models/inspect-models.ts";
import { isRecord } from "~/support/guards.ts";

export type InspectGuard = {
  home: string;
  isOn: () => Promise<boolean>;
  inspector: () => Promise<InspectorChoice>;
  from?: Pick<InspectContext, "registry" | "reports">;
};

export type Held = {
  kind: Verdict;
  findings: Finding[];
  verb: "Install" | "Run";
  isAlone: boolean;
  runs?: string;
  row?: string;
  notes: string[];
};

type Snapshot = { folder: string; manager: Manager; keys: string[] };

type Memo = { held: Held | null; before: Snapshot[] };

const INSPECTION = "slash.inspection";

type Options = {
  guard: InspectGuard | undefined;
  harness: () => Harness;
  warn: (message: string) => void;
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
  if (inspection.kind === "nothing" || inspection.kind === "unknown") return null;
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

export function createInspections({ guard, harness, warn }: Options) {
  const show = (api: HookApi, inspecting: Inspecting | undefined) =>
    harness().commit(async (tx) => {
      const { tools } = await tx.doc(LiveDoc, api.conversationId);
      const slot = tools?.find((one) => one.taskId === api.taskId);
      if (slot && inspecting) slot.details = { inspecting };
      else if (slot) delete slot.details;
    }, BACKGROUND_CONTEXT);

  function progressOf(api: HookApi, noun: Noun) {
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

  async function inspected(command: string, cwd: string, api: HookApi, context: Context, only?: Set<string>) {
    const progress = progressOf(api, nounOf(broughtIn(command, cwd)));
    try {
      return await inspect(command, cwd, {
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

  const memoOf = (api: HookApi, context: Context) => api.memo<Memo>(INSPECTION, context);

  async function look(command: string, cwd: string, api: HookApi, context: Context) {
    const memo = await memoOf(api, context);
    if (memo) return memo.held ?? undefined;
    if (!guard || broughtIn(command, cwd).length === 0 || !(await guard.isOn())) return undefined;
    const installs = broughtIn(command, cwd);
    const before = snapshots(installs);
    const held = heldOf(command, cwd, installs, await inspected(command, cwd, api, context));
    const kept = JSON.parse(JSON.stringify({ held, before })) as Memo;
    return (await api.memo<Memo>(INSPECTION, kept, context)).held ?? undefined;
  }

  async function recall(api: HookApi, context: Context) {
    return (await memoOf(api, context))?.held ?? undefined;
  }

  async function accept({ kind, findings }: Held) {
    if (kind !== "unsure") return;
    await openLog(guard!.home).accepted(findings.flatMap(({ candidate }) => candidate ?? []));
  }

  function noted({ findings }: Held) {
    warn(`Not run. ${toldAgent(findings.slice(0, 1))}`);
  }

  async function installedSince(before: Snapshot[], api: HookApi, context: Context) {
    const findings: Finding[] = [];
    for (const { folder, manager, keys } of before) {
      const added = new Set(lockedKeys(folder)).difference(new Set(keys));
      if (added.size === 0) continue;
      const command = manager === "npm" ? "npm ci" : `${manager} install --frozen-lockfile`;
      const found = await inspected(command, folder, api, context, added);
      if (found.kind === "unsafe" || found.kind === "unsure") findings.push(...found.findings);
    }
    return findings;
  }

  async function after(result: ToolExecutionResult, didRun: boolean, api: HookApi, context: Context) {
    const memo = await memoOf(api, context);
    if (!memo) return undefined;
    const findings = didRun ? await installedSince(memo.before, api, context) : [];
    const row = memo.held?.row;
    if (!row && findings.length === 0) return undefined;
    const details = isRecord(result.details) ? result.details : {};
    const marked = { ...result, details: { ...details, ...(row ? { inspected: row } : {}) } };
    if (findings.length === 0) return marked;
    warn(`Installed, and not found safe. ${toldAgent(findings.slice(0, 1))}`);
    const told = { code: "inspected", severity: "warn" as const, message: afterInstall(findings) };
    return { ...marked, diagnostics: [...(result.diagnostics ?? []), told] };
  }

  return { look, recall, accept, noted, after };
}

export type Inspections = ReturnType<typeof createInspections>;
