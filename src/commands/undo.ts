import { forStream } from "~/console/rendering/rows.ts";
import type { App } from "~/app.ts";
import { age } from "~/commands/sessions/session-list.ts";
import { UNDO_OLDER, UNDO_YES } from "~/commands/command-line/words.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { underHome } from "~/config/home.ts";
import type { UndoPage, UndoPages, UndoRow } from "~/console/prompts/undo-prompt.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Terminal } from "~/console/terminal.ts";
import { describePlace, type Place, type PlaceKind } from "~/sessions/place.ts";
import { counted } from "~/support/counted.ts";
import type { Step } from "~/undo/changes.ts";
import type { Current } from "~/undo/file-state.ts";
import { undoStore } from "~/undo/history.ts";
import { KEPT_DAYS } from "~/undo/kept.ts";
import { takeCoverageNews } from "~/undo/notes.ts";
import { isGitInstalled } from "~/undo/repository.ts";
import {
  applyUndo,
  type Busy,
  type Direction,
  type DoubtKind,
  type Finding,
  isDoubted,
  type Listing,
  listUndo,
  type Offer,
  type Outcome,
} from "~/undo/restore.ts";

const NO_GIT = "git is not installed, so there is nothing to undo. Install git to keep snapshots.";
const TOUCHED_ONLY = "Only files changed with write and edit are kept here, not those changed by commands";

const WHY = {
  changedSince: "changed since",
  besideRun: "changed beside the run",
  cutOff: "the run was cut off",
  mayBeOlder: "may be older than the run",
  onlyCopy: "may hold what a file left alone had",
  editedBetween: "holds an edit made while the job ran",
} satisfies Record<DoubtKind, string>;

const LONGEST_NAME = 60;

type Request = { place: PlaceKind; direction: Direction; isConfirmed: boolean; past: number };

function undoWords(kind: PlaceKind, direction: Direction) {
  const global = kind === "global" ? " g" : "";
  return `${COMMAND_NAME}${global} undo${direction === "back" ? " back" : ""}`;
}

const olderCommand = (kind: PlaceKind, past: number) =>
  `${undoWords(kind, "undo")} ${UNDO_YES}${` ${UNDO_OLDER}`.repeat(past + 1)}`;

const say = (text: string) => process.stdout.write(forStream(`${text}\n`, process.stdout));

export async function undoCommand(app: App, { place: kind, direction, isConfirmed, past }: Request) {
  const place = await describePlace(kind, process.cwd(), app.home);
  if (app.terminal.isInteractive && !isConfirmed) return showUndo(app, place, direction, past);
  if (!isGitInstalled()) throw new Error(NO_GIT);
  const store = undoStore(place.sessions);
  const listing = await listUndo(store, place.cwd, { isGlobal: kind === "global", past });
  const offer = listing.offers[direction];
  if (listing.busy || !offer) {
    say(listing.busy ? working(listing.busy, kind, direction) : nothing(direction, listing, past));
    return;
  }
  if (isConfirmed) {
    const outcome = await applyUndo(store, offer, { includesChanged: false });
    const isStuck = outcome.kind === "done" && outcome.restored.length === 0 && offer.hasOlder;
    const older = isStuck ? [`${olderCommand(kind, past)} goes to the run before`] : [];
    say([...report(kind, direction, outcome, offer), ...older].join("\n"));
    return;
  }
  const { title, rows, notes } = pageOf(offer, listing, place);
  const lines = rows.map(
    ({ what, path, detail, kind }) => `${what}\t${path}\t${kind === "doubted" ? `${detail}, left alone` : detail}`,
  );
  const older = direction === "back" ? "" : ` ${UNDO_OLDER}`.repeat(past);
  const yes = `${undoWords(kind, direction)}${older} ${UNDO_YES}`;
  const hasReady = offer.findings.some((finding) => finding.kind === "ready");
  const footer = offer.passes
    ? `Nothing to put back here: ${yes} goes to the run before`
    : hasReady
      ? `${yes} puts these back`
      : offer.hasOlder
        ? `Nothing to put back here: ${olderCommand(kind, past)} goes to the run before`
        : "Nothing to put back here";
  say([title, ...lines.map((line) => line.trimEnd()), ...notes, footer].join("\n"));
}

export async function showUndo(app: App, place: Place, start: Direction = "undo", past = 0): Promise<void> {
  const { terminal } = app;
  if (!isGitInstalled()) return terminal.note(NO_GIT);
  const store = undoStore(place.sessions);
  const listing = await listUndo(store, place.cwd, { isGlobal: place.kind === "global", past });
  if (listing.busy) return terminal.note(working(listing.busy, place.kind, start));
  const { undo, back } = listing.offers;
  if (!undo && !back) return terminal.note(nothing("undo", listing, past));
  const pages: UndoPages = {
    undo: undo && pageOf(undo, listing, place),
    back: back && pageOf(back, listing, place),
    start,
    empty: nothing("undo", listing, past),
  };
  const answer = await terminal.confirmUndo(pages);
  if (answer.kind === "close") return;
  if (answer.kind === "older") return showUndo(app, place, "undo", past + 1);
  const offer = listing.offers[answer.page];
  if (!offer) return;
  const outcome = await applyUndo(store, offer, { includesChanged: answer.includesChanged });
  if (outcome.kind === "passed") return showUndo(app, place, answer.page, past);
  for (const line of report(place.kind, answer.page, outcome)) terminal.note(line);
}

export async function sayUndoCoverage(terminal: Terminal, place: Place) {
  if (!(await takeCoverageNews(undoStore(place.sessions)).catch(() => false))) return;
  terminal.note("This folder is too big for a full snapshot: undo only covers files changed with write and edit");
}

const named = (title: string) => cut(clean(title).split("\n")[0]!, LONGEST_NAME);

function working({ title, startedAt }: Busy, kind: PlaceKind, direction: Direction) {
  return `A run is still working here: ${named(title)} · started ${age(startedAt)} · run ${undoWords(kind, direction)} again when it has ended`;
}

function nothing(direction: Direction, { isWhole, problem }: Listing, past: number) {
  const where = past === 0 ? "here" : "further back";
  const none =
    direction === "back" ? "There is no undo to take back" : `Nothing to undo: no run has changed a file ${where}`;
  const why = [
    ...(problem === undefined ? [] : [`the last snapshot failed: ${problem}`]),
    ...(isWhole ? [] : ["only files changed with write and edit are kept here"]),
  ];
  return [none, ...why].join(" · ");
}

function pageOf(offer: Offer, listing: Listing, place: Place): UndoPage {
  const { run, direction, findings, past } = offer;
  const last = past === 0 ? "Undo the last run" : "Undo an earlier run";
  const heading = direction === "undo" ? last : "Take back the last undo, which did this";
  const elsewhere = run.folder === place.cwd ? [] : [`in ${underHome(run.folder)}`];
  const title = [heading, age(run.endedAt), ...elsewhere, clean(run.title).split("\n")[0]].join(" · ");
  const skipped = direction === "undo" ? run.skipped : [];
  const rows: UndoRow[] = [
    ...findings.map(rowOf),
    ...skipped.map((path): UndoRow => {
      return {
        what: "changed",
        path: clean(path),
        detail: "ignored, over 5 MB or unreadable, not kept",
        kind: "leftAlone",
      };
    }),
  ];
  const notes = [
    ...(run.isInterrupted ? ["This run was cut off: the list holds all that changed since it began"] : []),
    ...(run.isShared ? ["Another run worked here at the same time: the list may hold its changes"] : []),
    ...(listing.problem === undefined ? [] : [`The last snapshot failed: ${clean(listing.problem)}`]),
    ...(listing.isWhole && run.reach !== "partial" ? [] : [TOUCHED_ONLY]),
  ];
  return { title, rows, notes, passes: offer.passes, hasOlder: offer.hasOlder };
}

const LEFT = { already: "already as before", blocked: "cannot be put back" };

function rowOf({ change, current, kind }: Finding): UndoRow {
  const row = { what: whatHappened(change), path: clean(change.path) };
  if (isDoubted(kind)) return { ...row, detail: WHY[kind], effect: effectOn(change, current), kind: "doubted" };
  if (kind !== "ready") return { ...row, detail: LEFT[kind], kind: "leftAlone" };
  const { lines } = change;
  const counted = lines ? [lines.added && `+${lines.added}`, lines.removed && `-${lines.removed}`] : [];
  return { ...row, detail: counted.filter(Boolean).join(" "), kind };
}

function effectOn({ before }: Step, current: Current) {
  if (before.kind === "absent") return "will be deleted";
  return current.kind === "absent" ? "will come back" : "will be overwritten";
}

function whatHappened({ before, after }: Step) {
  if (before.kind === "absent") return "created";
  return after.kind === "absent" ? "deleted" : "changed";
}

function report(kind: PlaceKind, direction: Direction, outcome: Outcome, of?: Offer) {
  const word = undoWords(kind, "undo");
  const run = of && `the run of ${age(of.run.endedAt)}: ${named(of.run.title)}`;
  switch (outcome.kind) {
    case "outdated":
      return [`A newer run changed files here: nothing was changed, run ${undoWords(kind, direction)} again`];
    case "busy":
      return [working(outcome.run, kind, direction)];
    case "passed": {
      const again = `${undoWords(kind, direction)} --yes`;
      return [`Nothing to put back from ${run} · ${again} again goes on with the run before`];
    }
    case "done": {
      const { restored, left } = outcome;
      const count = counted(restored.length, "file");
      const next =
        direction === "undo"
          ? `${word} again goes one run further back, and r there takes this back`
          : `${word} undoes it again`;
      return [
        restored.length === 0 ? "Nothing was changed" : `Put ${count} back · ${next}`,
        ...(run ? [`That was ${run}`] : []),
        ...(outcome.keptIn ? [`What was there is kept for ${KEPT_DAYS} days in ${underHome(outcome.keptIn)}`] : []),
        ...(left.length === 0 ? [] : [`Left alone: ${left.map(clean).join(", ")}`]),
      ];
    }
  }
}
