import type { AgentProgress } from "~/console/components/agent-progress.ts";
import type { Output } from "~/console/components/command-output.ts";
import { hasDetail, type SearchRoute, type ToolCall } from "~/console/components/tool-group.ts";
import type { createAnswerOutput } from "~/console/answer-output.ts";
import { plainReport } from "~/console/plain-report.ts";
import type { Report } from "~/console/report.ts";
import { reportedSurface } from "~/console/reported-surface.ts";
import type { RunView } from "~/console/work/run-view.ts";

export const KEPT_SIZE = 1_000_000;

type Way = "intro" | "sent" | "measurements" | "changes" | "aside" | "print" | "note" | "verbatim" | "warn" | "fail";

type Entry =
  | { kind: "said"; way: Way; text: string }
  | { kind: "tool"; call: ToolCall }
  | { kind: "thinking" | "answer"; text: string }
  | { kind: "endThought" | "endMessage" };

function sizeOf(entry: Entry) {
  switch (entry.kind) {
    case "tool":
      return JSON.stringify(entry.call).length;
    case "endThought":
    case "endMessage":
      return 1;
    default:
      return entry.text.length;
  }
}

function play(view: RunView, entry: Entry) {
  switch (entry.kind) {
    case "said": {
      const goesOn = entry.way === "print" || entry.way === "note" || entry.way === "verbatim" || entry.way === "warn";
      if (goesOn) view.surface.showAllText();
      else view.finish();
      return view.report[entry.way](entry.text);
    }
    case "tool":
      return view.report.tool(entry.call);
    case "thinking":
    case "answer":
      return view.surface[entry.kind](entry.text);
    case "endThought":
    case "endMessage":
      return view.surface[entry.kind]();
    default:
      return entry satisfies never;
  }
}

export function createJournal(kept = KEPT_SIZE) {
  const entries: { entry: Entry; size: number }[] = [];
  let size = 0;
  let marked = 0;
  let isCut = false;
  let watching: RunView | undefined;
  let arrived = 0;
  let owner: string | undefined;

  function trim() {
    while (size > kept && entries.length > 1) {
      size -= entries.shift()!.size;
      marked = Math.max(0, marked - 1);
      arrived = Math.max(0, arrived - 1);
      isCut = true;
    }
  }

  function replace(at: number, entry: Entry) {
    const next = sizeOf(entry);
    size += next - entries[at]!.size;
    entries[at] = { entry, size: next };
    trim();
  }

  function add(entry: Entry) {
    entries.push({ entry, size: 0 });
    replace(entries.length - 1, entry);
  }

  function running(id: string) {
    const at = entries.findLastIndex(({ entry }) => entry.kind === "tool" && entry.call.id === id);
    const found = entries[at]?.entry;
    return found?.kind === "tool" && found.call.state === "running" ? { at, call: found.call } : undefined;
  }

  function record(entry: Entry) {
    add(entry);
    if (watching) play(watching, entry);
  }

  function forget(count: number) {
    for (const dropped of entries.splice(0, count)) size -= dropped.size;
    marked = Math.max(0, marked - count);
    isCut = false;
  }

  return {
    arrive() {
      arrived = entries.length;
    },
    belongsTo(session: string) {
      if (owner === session) return false;
      if (owner !== undefined) forget(arrived);
      owner = session;
      return true;
    },
    say(way: Way, text: string) {
      record({ kind: "said", way, text });
    },
    tool(call: ToolCall) {
      const known = running(call.id);
      if (!known) return record({ kind: "tool", call });
      replace(known.at, { kind: "tool", call });
      if (watching) play(watching, { kind: "tool", call });
    },
    output(id: string, output: Output) {
      const known = running(id);
      if (known) replace(known.at, { kind: "tool", call: { ...known.call, output } });
      watching?.report.toolOutput(id, output);
    },
    progress(id: string, progress: AgentProgress) {
      const known = running(id);
      if (known) replace(known.at, { kind: "tool", call: { ...known.call, progress } });
      watching?.report.toolProgress(id, progress);
    },
    search(id: string, route: SearchRoute) {
      const known = running(id);
      if (known) replace(known.at, { kind: "tool", call: { ...known.call, ...route } });
      watching?.report.toolSearch(id, route);
    },
    chunk(kind: "thinking" | "answer", text: string) {
      const last = entries.at(-1)?.entry;
      if (last?.kind === kind) replace(entries.length - 1, { kind, text: last.text + text });
      else add({ kind, text });
      if (watching) play(watching, { kind, text });
    },
    end(kind: "endThought" | "endMessage") {
      record({ kind });
    },
    mark() {
      marked = entries.length;
    },
    hides: (columns: number) =>
      entries
        .slice(marked)
        .some(({ entry }) => entry.kind === "thinking" || (entry.kind === "tool" && hasDetail(entry.call, columns))),
    isCut: () => isCut,
    watch(view: RunView): Disposable {
      for (const { entry } of entries) play(view, entry);
      view.surface.showAllText();
      watching = view;
      return { [Symbol.dispose]: () => void (watching = undefined) };
    },
  };
}

export type Journal = ReturnType<typeof createJournal>;

export function journalled(report: Report, journal: Journal): Report {
  const said = (way: Way) => (text: string) => {
    journal.say(way, text);
    report[way](text);
  };
  return {
    intro: said("intro"),
    sent: said("sent"),
    measurements: said("measurements"),
    changes: said("changes"),
    aside: said("aside"),
    print: said("print"),
    note: said("note"),
    verbatim: said("verbatim"),
    warn: said("warn"),
    fail: said("fail"),
    tool(call) {
      journal.tool(call);
      report.tool(call);
    },
    toolOutput(id, output) {
      journal.output(id, output);
      report.toolOutput(id, output);
    },
    toolProgress(id, progress) {
      journal.progress(id, progress);
      report.toolProgress(id, progress);
    },
    toolSearch(id, route) {
      journal.search(id, route);
      report.toolSearch(id, route);
    },
    working: report.working,
  };
}

type Answers = ReturnType<typeof createAnswerOutput>;

export function journalledAnswers(answers: Answers, journal: Journal): Answers {
  const chunk = (kind: "thinking" | "answer") => (text: string) => {
    journal.chunk(kind, text);
    answers[kind](text);
  };
  const end = (kind: "endThought" | "endMessage") => () => {
    journal.end(kind);
    answers[kind]();
  };
  return {
    ...answers,
    thinking: chunk("thinking"),
    answer: chunk("answer"),
    endThought: end("endThought"),
    endMessage: end("endMessage"),
  };
}

export function recordingSurface(journal: Journal) {
  const none = () => {};
  const silent = journalled({ ...plainReport(none), working: none }, journal);
  const unprinted = {
    thinking: none,
    answer: none,
    endThought: none,
    endMessage: none,
    textHasFlowedOut: async () => {},
  };
  return {
    ...reportedSurface(silent, none),
    ...journalledAnswers(unprinted, journal),
    streamsAnswers: true,
    startRun: none,
    idle: none,
    rest: none,
    showAllText: none,
  };
}
