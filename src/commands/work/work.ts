import type { Conversation } from "~/agent/conversation.ts";
import type { App } from "~/app.ts";
import { countsOf } from "~/commands/work/kinds.ts";
import { EMPTY, readOwn, readUnderWay, type Snapshot } from "~/commands/work/snapshot.ts";
import { openWorkList } from "~/commands/work/list.ts";
import type { TaskAnswer } from "~/console/prompts/task-list.ts";
import type { Place } from "~/sessions/place.ts";
import { openTaskStore } from "~/tasks/store.ts";

const OWN_EVERY_MS = 250;
const TASKS_EVERY_MS = 2000;

export type Chosen = Exclude<TaskAnswer, { kind: "closed" }>;

export type WorkAt = { conversation: Conversation; place: Place; task?: number; keepsOnLeaving?: boolean };

function every(milliseconds: number, read: () => Promise<void>): Disposable {
  let timer: Timer | undefined;
  let isStopped = false;
  async function tick() {
    await read().catch(() => {});
    if (!isStopped) timer = setTimeout(tick, milliseconds);
  }
  void tick();
  return {
    [Symbol.dispose]() {
      isStopped = true;
      clearTimeout(timer);
    },
  };
}

export function createWork(app: App, at: WorkAt) {
  const { terminal } = app;
  const tasks = () => openTaskStore(app.home);
  let snapshot: Snapshot = EMPTY;
  let chooser: ((chosen: Chosen) => void) | undefined;

  const source = { counts: () => countsOf(snapshot), open: () => void openWorkList(app, work) };

  function keep(part: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...part };
    terminal.repaintWork(source);
  }

  const polls = new DisposableStack();
  if (terminal.isInteractive) {
    polls.use(
      every(OWN_EVERY_MS, async () => keep(await readOwn(at.conversation, { withSteps: terminal.isViewing() }))),
    );
    polls.use(every(TASKS_EVERY_MS, async () => keep({ tasks: await readUnderWay(tasks(), at.place, at.task) })));
  }

  const work = {
    ...at,
    tasks,
    snapshot: () => snapshot,
    async read() {
      keep(await readOwn(at.conversation, { withSteps: false }));
    },
    show: () => terminal.showWork(source),
    chooser: () => chooser,
    onChoice(choose: (chosen: Chosen) => void): Disposable {
      chooser = choose;
      return { [Symbol.dispose]: () => void (chooser = undefined) };
    },
    [Symbol.dispose]: () => polls.dispose(),
  };
  return work;
}

export type Work = ReturnType<typeof createWork>;

export function hasOwnWork(work: Work) {
  const { agent, command, terminal, schedule } = countsOf(work.snapshot());
  return [agent, command, terminal, schedule].some(Boolean);
}
