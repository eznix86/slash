import type { App } from "~/app.ts";
import { hasWork, leaveQuestion } from "~/commands/chat/leaving.ts";
import { type Listed, stopOrRemove } from "~/commands/tasks/task-actions.ts";
import { visitTerminal } from "~/commands/work/terminal-visit.ts";
import { agentView, commandView } from "~/commands/work/views.ts";
import { type Listing, moreEnded, workRows } from "~/commands/work/kinds.ts";
import type { Chosen, Work } from "~/commands/work/work.ts";
import type { RowKeys, RowTarget, TaskRow, TaskSource } from "~/console/prompts/task-list.ts";
import type { Move, Page } from "~/console/work/page.ts";
import { describeFailure } from "~/support/interrupt.ts";
import { listTasks, type Task } from "~/tasks/state.ts";

const REFRESH_MS = 1000;
const LATER = "A task opens at › after this run";

const ENTER_WORDS = {
  open: "opens",
  read: "reads",
  type: "types in it · ctrl+] leaves",
  choose: "chooses",
} satisfies Record<RowKeys["entry"], string>;

function keys(row: RowKeys | undefined) {
  if (!row) return "esc back";
  const onward = row.canContinue ? " · c continues" : "";
  const removal = row.removal === "none" ? "" : ` · x twice ${row.removal}s`;
  return `enter ${ENTER_WORDS[row.entry]}${removal}${onward} · esc back`;
}

export const listedBy = (work: Work, tasks: () => Task[]): Listed => ({
  store: work.tasks(),
  tasks,
  here: { conversation: work.conversation, own: () => work.snapshot().own },
});

async function otherTasks(work: Work) {
  return (await listTasks(work.tasks())).filter((task) => task.record.id !== work.task);
}

const ALL_TASKS: TaskRow = { target: { kind: "all" }, title: "All tasks", status: "", state: "open", heading: "" };

function listPage(app: App, work: Work, first: Task[], last: TaskRow[] = []): Page {
  let all = first;
  let notice: string | undefined;
  let repaint = () => {};
  const listed = listedBy(work, () => all);
  const listing = (): Listing => ({ ...work.snapshot(), all });

  async function reload() {
    all = await otherTasks(work);
    repaint();
  }

  const refresh = () => reload().catch(() => {});

  const source: TaskSource = {
    title: "",
    empty: "Nothing is running",
    holdsChoice: true,
    fillsScreen: true,
    footnote: () => moreEnded(listing()),
    rows: () => [...workRows(app, listing()), ...last],
    problem: () => notice,
    keys,
    leaving() {
      const { own } = work.snapshot();
      const isLeaving = work.chooser() !== undefined && !work.keepsOnLeaving;
      return isLeaving && hasWork(own) ? leaveQuestion("Enter", own, { canKeep: false }) : undefined;
    },
    confirm(target: RowTarget) {
      notice = undefined;
      void stopOrRemove(listed, target)
        .catch((error: unknown) => void (notice = describeFailure(error)))
        .then(refresh);
    },
  };

  function openAtPrompt(chosen: Chosen): Move | undefined {
    const choose = work.chooser();
    if (!choose) return void (notice = LATER);
    choose(chosen);
    return { kind: "leave" };
  }

  function visit(job: number): Move {
    return {
      kind: "visit",
      async visit(closed) {
        try {
          const { note, typedAfter } = await visitTerminal(app.terminal, work.conversation, job, { closed });
          notice = note;
          return typedAfter;
        } catch (error) {
          notice = describeFailure(error);
          return new Uint8Array();
        } finally {
          void work
            .read()
            .then(reload)
            .catch(() => {});
        }
      },
    };
  }

  function follow(chosen: Chosen): Move | undefined {
    const { target } = chosen;
    switch (target.kind) {
      case "agent":
        return { kind: "push", page: app.terminal.pages.live(agentView(app, work, target.id)) };
      case "command":
        return { kind: "push", page: app.terminal.pages.live(commandView(app, work, target.job)) };
      case "terminal":
        return target.isHere ? visit(target.job) : openAtPrompt(chosen);
      case "task":
      case "job":
      case "schedule":
      case "saved":
      case "session":
      case "all":
        return openAtPrompt(chosen);
      default:
        return target satisfies never;
    }
  }

  const page = app.terminal.pages.list(source, (answer) =>
    answer.kind === "closed" ? { kind: "back" } : follow(answer),
  );

  return {
    ...page,
    open(controls) {
      const opened = page.open(controls);
      repaint = controls.repaint;
      const reread = setInterval(refresh, REFRESH_MS);
      const redraw = setInterval(controls.repaint, REFRESH_MS / 4);
      void refresh();
      return {
        [Symbol.dispose]() {
          clearInterval(reread);
          clearInterval(redraw);
          repaint = () => {};
          opened[Symbol.dispose]();
        },
      };
    },
  };
}

export function openWorkList(app: App, work: Work) {
  app.terminal.look(listPage(app, work, work.snapshot().tasks));
}

export async function showWorkList(app: App, work: Work) {
  const [all] = await Promise.all([otherTasks(work), work.read()]);
  app.terminal.look(listPage(app, work, all, [ALL_TASKS]));
}
