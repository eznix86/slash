import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withCopy } from "~/agent/questions/checked-copy.ts";
import { systemNetwork } from "~/agent/web/network.ts";
import { askModel, printable, promptOf } from "~/inspect/ask.ts";
import { broughtIn } from "~/inspect/brought-in.ts";
import type { Install, NpmInstall } from "~/inspect/install.ts";
import { CHECK, isFromToday, type Known, type Line, openLog } from "~/inspect/log.ts";
import { npmSource } from "~/inspect/npm-source.ts";
import type { Quick } from "~/inspect/quick.ts";
import { openRegistry, PUBLIC_REGISTRY, type Registry } from "~/inspect/registry.ts";
import { PUBLIC_REPORTS, reportsOf } from "~/inspect/reports.ts";
import { scanned } from "~/inspect/scan.ts";
import { scriptSource } from "~/inspect/script-source.ts";
import {
  type Candidate,
  type Finding,
  type Gathered,
  type InspectContext,
  type Inspection,
  type InspectingModel,
  type Limits,
  type Read,
  Refusal,
  type Services,
  type Subject,
  type Verdict,
} from "~/inspect/types.ts";
import type { InspectorChoice } from "~/models/inspect-models.ts";
import { mapAtMost } from "~/support/map-at-most.ts";

const AT_ONCE = 8;
const UNLIMITED: Limits = {
  isBare: true,
  hiddenBy: () => undefined,
  siteBar: async () => undefined,
  deniedBy: () => undefined,
};
export const MOST_CHARACTERS = 500_000 * 4;
const YOUNG_MS = 90 * 86_400_000;

type Judged = Finding & { verdict: Verdict; read: Read; copy?: Candidate["copy"] };

type Looked = { candidate: Candidate; subject: Subject; quick: Quick; size: number };

type Answered = Pick<Judged, "verdict" | "finding" | "file" | "read">;

type Answers = Awaited<ReturnType<ReturnType<typeof openLog>["answers"]>>;

type Run = {
  context: InspectContext;
  services: Services;
  scratch: string;
  judged: (candidate: Candidate, answer: Answered, model?: string) => Promise<void>;
};

const unsure = (finding: string) =>
  ({ verdict: "unsure", finding: printable(finding), file: "", read: "quick" }) as const;

function failureOf(error: unknown, otherwise: string) {
  return error instanceof Refusal ? error.message : otherwise;
}

function isKnownSafe({ local }: NpmInstall, answers: Answers) {
  if (!local?.integrity) return false;
  return answers({ key: `npm:${local.name}:${local.version}`, print: local.integrity })?.verdict === "safe";
}

type Gathering = Omit<Run, "judged"> & { answers: Answers };

async function gathered(install: Install, registry: Registry, run: Gathering): Promise<Gathered> {
  const { services, scratch } = run;
  const refused = (name: string, finding: string) => ({
    candidates: [],
    refused: [{ name: printable(name), finding: printable(finding), file: "" }],
  });
  try {
    switch (install.kind) {
      case "npm": {
        if (isKnownSafe(install, run.answers)) return { candidates: [], refused: [] };
        const host = new URL(services.registry).hostname;
        const barred = services.limits.deniedBy(host) ?? (await services.limits.siteBar(host));
        if (barred !== undefined) throw new Refusal(barred);
        const isKnown = (known: Known) => run.answers(known) !== undefined;
        return await npmSource(install, { registry, services, scratch, isKnown });
      }
      case "script":
        return await scriptSource(install, services, run.context.home);
      case "refused":
        return refused(install.name, install.finding);
      case "unknown":
        return { candidates: [], refused: [] };
      default:
        return install satisfies never;
    }
  } catch (error) {
    services.signal.throwIfAborted();
    const name = install.kind === "npm" ? install.specs.join(" ") || "the lock file" : "a script";
    return refused(name, failureOf(error, "it could not be fetched"));
  }
}

async function everyOne<T>(items: readonly T[], run: Run, work: (item: T, at: number) => Promise<void>) {
  const numbered = items.map((item, at) => ({ item, at }));
  const failures: unknown[] = [];
  await mapAtMost(AT_ONCE, numbered, async ({ item, at }) => {
    try {
      run.services.signal.throwIfAborted();
      await work(item, at);
    } catch (error) {
      failures.push(error);
    }
  });
  run.services.signal.throwIfAborted();
  if (failures.length > 0) throw failures[0];
}

async function lookAt(candidates: Candidate[], run: Run) {
  const looked: Looked[] = [];
  const { signal, now } = run.services;
  await everyOne(candidates, run, async (candidate, at) => {
    try {
      const subject = await candidate.fetch(join(run.scratch, `package-${at}`));
      const limits = { signal, withinMs: run.context.scanWithinMs };
      const { quick, size } = await scanned({ kind: "quick" as const, subject, now }, limits);
      looked.push({ candidate, subject, quick, size });
    } catch (error) {
      signal.throwIfAborted();
      await run.judged(candidate, unsure(failureOf(error, "it could not be fetched")));
    }
  });
  return looked;
}

const isNoticed = ({ quick }: Looked) => quick.reasons.length > 0 || quick.install.commands.length > 0;

function rank({ candidate, subject, quick }: Looked, now: number) {
  if (subject.kind === "install script or recipe" || quick.install.commands.length > 0) return 0;
  if (quick.reasons.length > 0) return 1;
  if (candidate.isAsked) return 2;
  return subject.published !== undefined && now - subject.published < YOUNG_MS ? 3 : 4;
}

const QUIET = { verdict: "safe", finding: "the quick check noticed nothing", file: "" } as const;
async function excerptsFor({ subject, quick, candidate }: Looked, run: Run) {
  try {
    const limits = { signal: run.services.signal, withinMs: run.context.scanWithinMs };
    return await scanned({ kind: "excerpts" as const, subject, quick, scratch: run.scratch }, limits);
  } catch (error) {
    run.services.signal.throwIfAborted();
    await run.judged(candidate, unsure(failureOf(error, "its files could not be read")));
    return undefined;
  }
}

async function promptsFor(looked: Looked[], run: Run) {
  const { now } = run.services;
  const ordered = looked.toSorted((a, b) => rank(a, now) - rank(b, now) || a.size - b.size);
  const prompts: { one: Looked; prompt: string; unshown: string[] }[] = [];
  const left: Looked[] = [];
  let room = run.context.room ?? MOST_CHARACTERS;
  for (const one of ordered) {
    run.services.signal.throwIfAborted();
    if (room < one.quick.facts.length) {
      left.push(one);
      continue;
    }
    const excerpts = await excerptsFor(one, run);
    if (!excerpts) continue;
    const prompt = promptOf(one.quick.facts, excerpts.text);
    if (prompt.length > room) left.push(one);
    else {
      room -= prompt.length;
      prompts.push({ one, prompt, unshown: excerpts.unshown });
    }
  }
  return { prompts, left };
}

async function readByModel(looked: Looked[], model: InspectingModel, run: Run) {
  const { prompts, left } = await promptsFor(looked, run);
  for (const one of left) {
    const why = one.quick.reasons.join(", ") || "it runs code on install";
    if (isNoticed(one)) {
      await run.judged(one.candidate, unsure(`too much to read at once, and the quick check noticed: ${why}`));
    } else await run.judged(one.candidate, { ...QUIET, read: "quick" }, "");
  }
  await everyOne(prompts, run, async ({ one, prompt, unshown }) => {
    try {
      const answer = await askModel(model, prompt, run.context);
      const isHidden = answer.verdict === "safe" && unshown.length > 0;
      const judged = isHidden
        ? { ...unsure(`part of what was noticed was not read: ${unshown.join(", ")}`), file: printable(unshown[0]!) }
        : answer;
      await run.judged(one.candidate, { ...judged, read: "model" }, `${model.provider}/${model.id}`);
    } catch {
      run.services.signal.throwIfAborted();
      await run.judged(one.candidate, unsure("the model could not be asked"));
    }
  });
}

function withoutModel(choice: Exclude<InspectorChoice, { kind: "model" }>) {
  switch (choice.kind) {
    case "ask":
      return "it was not read: inspect-model is ask";
    case "none":
      return "it was not read: no model is there to read it";
    case "unusable":
      return `it was not read: the model ${choice.name} cannot be used`;
    default:
      return choice satisfies never;
  }
}

async function check(candidates: Candidate[], run: Run) {
  if (candidates.length === 0) return;
  const choice = await run.context.inspector();
  const looked = await lookAt(candidates, run);
  if (choice.kind === "model") return readByModel(looked, choice.model, run);
  for (const { candidate } of looked) {
    await run.judged(candidate, unsure(withoutModel(choice)));
  }
}

const ONLY_THE_COPY = "the server can send other code to curl, so only the checked copy was found harmless";

type Now = { fresh: number; readNow: number; by?: string };

async function copiesOf(judged: Judged[]) {
  const [only, ...others] = judged.filter((one) => one.copy);
  if (!only || others.length > 0) return {};
  const copy = await only.copy!();
  return only.verdict === "safe" ? { checked: copy, asRead: copy } : { asRead: copy };
}

type Summing = { isReportMissing: boolean; tools: string[]; now: Now; isRunAsRead: boolean };

function runsTheCopy(installs: Install[], command: string) {
  const [url, ...others] = installs.flatMap((one) =>
    one.kind === "script" && one.from.kind === "address" ? [one.from.url] : [],
  );
  return url !== undefined && others.length === 0 && withCopy(command, url, "") !== undefined;
}

async function summed(judged: Judged[], { isReportMissing, tools, now, isRunAsRead }: Summing): Promise<Inspection> {
  const final = judged.map((one) => {
    if (!one.copy) return one;
    const known = isRunAsRead ? one : { ...one, candidate: undefined };
    const isAccepted = isRunAsRead && one.read === "person";
    if (one.verdict !== "safe" || isAccepted) return known;
    return { ...known, verdict: "unsure" as const, finding: ONLY_THE_COPY };
  });
  const of = (verdict: Verdict): Finding[] =>
    final
      .filter((one) => one.verdict === verdict)
      .map(({ name, finding, file, candidate }) => ({ name, finding, file, candidate }));
  const checked = {
    count: final.length,
    read: final.filter((one) => one.read === "model").length,
    unread: final.filter((one) => one.verdict === "safe" && one.read === "quick").length,
    isReportMissing,
    ...(await copiesOf(judged)),
    ...now,
  };
  const unsafe = of("unsafe");
  const findings = [...unsafe, ...of("unsure")];
  if (findings.length > 0) return { kind: unsafe.length > 0 ? "unsafe" : "unsure", findings, ...checked };
  if (tools[0] !== undefined) return { kind: "unknown", tool: tools[0] };
  return final.length > 0 ? { kind: "safe", ...checked } : { kind: "nothing" };
}

const isWanted = (key: string, { only }: InspectContext) => !only || only.has(key);

const refusedKey = (name: string) => `npm:${name.replace(/(?<=.)@(?=[^@]*$)/, ":")}`;

type Inspected = { context: InspectContext; services: Services; scratch: string; isRunAsRead: boolean };

async function inspected(installs: Install[], { context, services, scratch, isRunAsRead }: Inspected) {
  const registry = openRegistry(services);
  const log = openLog(context.home);
  const answers = await log.answers(services.now);
  const found: Gathered[] = [];
  for (const install of installs) {
    found.push(await gathered(install, registry, { context, services, scratch, answers }));
  }
  const everyFound = found.flatMap((one) => one.candidates).filter(({ key }) => isWanted(key, context));
  const candidates = [...new Map(everyFound.map((one) => [`${one.key} ${one.print}`, one])).values()];
  const refused = found.flatMap((one) => one.refused).filter(({ name }) => isWanted(refusedKey(name), context));
  const tools = installs.flatMap((install) => (install.kind === "unknown" ? [install.tool] : []));
  const judged: Judged[] = refused.map((finding) => ({ ...finding, verdict: "unsure", read: "quick" }));
  const total = candidates.length;
  let done = 0;
  const report = () => context.progress?.({ done, total });
  const count = (one: Judged) => {
    judged.push(one);
    done++;
    report();
  };

  const known = new Map(candidates.map((one) => [one, answers(one)]));
  const due = candidates.filter((one) => one.public && !isFromToday(known.get(one)?.reported, services.now));
  const asked = await reportsOf(
    due.map((one) => one.public!),
    services,
  );
  const date = new Date(services.now).toISOString();
  const reported = (candidate: Candidate) => (due.includes(candidate) && !asked.isMissing ? date : undefined);
  const lineOf = (candidate: Candidate, { verdict, finding, file, read }: Answered, model: string): Line => ({
    key: candidate.key,
    print: candidate.print,
    verdict,
    finding,
    file,
    read,
    model,
    date,
    check: CHECK,
    reported: reported(candidate),
  });

  const fresh: Candidate[] = [];
  const again: Line[] = [];
  if (total > 0) report();
  const about = ({ name, key, print, copy }: Candidate) => ({ name, candidate: { key, print }, copy });
  for (const candidate of candidates) {
    const line = known.get(candidate);
    const id = candidate.public && asked.reported.get(candidate.public);
    if (id) {
      const answer = { ...unsure(`there is a known report of malicious code: ${id}`), verdict: "unsafe" as const };
      again.push(lineOf(candidate, answer, ""));
      count({ ...about(candidate), ...answer });
    } else if (line) {
      if (reported(candidate)) again.push({ ...line, key: candidate.key, reported: date });
      count({
        ...about(candidate),
        verdict: line.verdict,
        finding: printable(line.finding),
        file: printable(line.file),
        read: line.read,
      });
    } else fresh.push(candidate);
  }
  await log.add(again);

  const now: Now = { fresh: fresh.length, readNow: 0 };
  const run: Run = {
    context,
    services,
    scratch,
    async judged(candidate, answer, model) {
      if (model !== undefined) await log.add([lineOf(candidate, answer, model)]);
      if (model && answer.read === "model") {
        now.readNow++;
        now.by = model;
      }
      count({ ...about(candidate), ...answer });
    },
  };
  await check(fresh, run);
  return summed(judged, { isReportMissing: asked.isMissing, tools, now, isRunAsRead });
}

function installsIn(command: string, folder: string): Install[] {
  try {
    return broughtIn(command, folder);
  } catch {
    return [{ kind: "refused", name: "the command", finding: "it cannot be read" }];
  }
}

export async function inspect(command: string, folder: string, context: InspectContext): Promise<Inspection> {
  const installs = installsIn(command, folder);
  if (installs.length === 0) return { kind: "nothing" };
  const services: Services = {
    registry: context.registry ?? PUBLIC_REGISTRY,
    reports: context.reports ?? PUBLIC_REPORTS,
    now: (context.now ?? Date.now)(),
    signal: context.signal ?? new AbortController().signal,
    scanWithinMs: context.scanWithinMs,
    limits: context.limits ?? UNLIMITED,
    network: context.network ?? systemNetwork,
  };
  services.signal.throwIfAborted();
  const scratch = await mkdtemp(join(tmpdir(), "slash-inspect-"));
  try {
    const isRunAsRead = runsTheCopy(installs, command);
    return await inspected(installs, { context, services, scratch, isRunAsRead });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
