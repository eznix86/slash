import type { Conversation } from "~/agent/conversation.ts";
import type { App } from "~/app.ts";
import type { LeftWork } from "~/commands/chat/leaving.ts";
import { findTask, printTask } from "~/commands/tasks/task-reading.ts";
import type { TaskChoice } from "~/commands/tasks/task-visit.ts";
import type { RowTarget, TaskAnswer } from "~/console/prompts/task-list.ts";
import { askHost } from "~/tasks/protocol.ts";
import { isUnderWay, jobsIn, schedulesIn, type Task } from "~/tasks/state.ts";
import { stopTask } from "~/tasks/stop.ts";
import type { TaskStore } from "~/tasks/store.ts";

export const HERE = 0;

export type Listed = {
  store: TaskStore;
  tasks: () => Task[];
  here?: { conversation: Conversation; own: () => LeftWork };
};

const taskNumbered = ({ tasks }: Listed, id: number) => tasks().find((task) => task.record.id === id);
const socketOf = ({ store }: Listed, { record }: Task) => store.socketPath(record.socket);

export async function stopOrRemove(listed: Listed, target: RowTarget) {
  const { store, here } = listed;
  switch (target.kind) {
    case "task": {
      const task = taskNumbered(listed, target.id);
      if (!task) return;
      if (isUnderWay(task.state)) return stopTask(store, task.record);
      if (!store.remove(target.id)) throw new Error(`Task ${target.id} is still ending`);
      return;
    }
    case "job":
    case "terminal": {
      if (target.kind === "terminal" && target.isHere) return here?.conversation.stopJobs("user", target.job);
      const task = taskNumbered(listed, target.task);
      return task && askHost(socketOf(listed, task), { kind: "stopJob", job: target.job }, 5000);
    }
    case "schedule": {
      if (target.task === HERE) return here?.conversation.removeSchedule(target.schedule);
      const task = taskNumbered(listed, target.task);
      return task && askHost(socketOf(listed, task), { kind: "removeSchedule", id: target.schedule }, 5000);
    }
    case "agent":
      return here?.conversation.stopSubagent(target.id);
    case "command":
      return here?.conversation.stopJobs("user", target.job);
    case "saved":
    case "session":
    case "all":
      return;
    default:
      return target satisfies never;
  }
}

async function printJob(app: App, listed: Listed, id: number, job: number) {
  const task = taskNumbered(listed, id);
  if (!task) return;
  const title = jobsIn(task.state).find((one) => one.id === job)?.title ?? `job ${job}`;
  const output = (await askHost(socketOf(listed, task), { kind: "output", job })).text;
  app.terminal.print([`● ${title}`]);
  app.terminal.verbatim(output);
}

function printSchedule(app: App, listed: Listed, id: number, schedule: string) {
  const task = taskNumbered(listed, id);
  const schedules = task ? schedulesIn(task.state) : (listed.here?.own().schedules ?? []);
  const found = schedules.find((one) => one.id === schedule);
  if (found) app.terminal.print([`● ${found.title} · ${found.when}`, ...found.prompt.split("\n")]);
}

export async function carryOut(
  app: App,
  listed: Listed,
  answer: Exclude<TaskAnswer, { kind: "closed" }>,
): Promise<TaskChoice | undefined> {
  const { target } = answer;
  switch (target.kind) {
    case "job":
      return void (await printJob(app, listed, target.task, target.job));
    case "terminal":
      await printJob(app, listed, target.task, target.job);
      return void app.terminal.note(`To type in it, open task ${target.task} first`);
    case "schedule":
      return void printSchedule(app, listed, target.task, target.schedule);
    case "saved":
    case "agent":
    case "command":
    case "session":
    case "all":
      return undefined;
    case "task": {
      const task = await findTask(listed.store, target.id);
      if (answer.kind === "read") return void (await printTask(app, listed.store, task));
      return { kind: answer.kind, record: task.record };
    }
    default:
      return target satisfies never;
  }
}
