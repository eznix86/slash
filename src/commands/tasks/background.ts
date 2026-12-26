import { modelForRun } from "~/agent/model-for-run.ts";
import type { App } from "~/app.ts";
import type { Action } from "~/commands/command-line/action.ts";
import { wentAway } from "~/commands/tasks/task-words.ts";
import { startTask } from "~/tasks/start-task.ts";
import { openTaskStore } from "~/tasks/store.ts";

export async function backgroundCommand(app: App, action: Extract<Action, { kind: "background" }>) {
  const { terminal } = app;
  const { prompt, place } = action;
  const model = await modelForRun(app, action.requestedModel);
  const lines: string[] = [];
  const warnings: string[] = [];
  const store = openTaskStore(app.home);
  const { task, worksIn } = await startTask(store, {
    folder: process.cwd(),
    place,
    model,
    prompt,
    asJob: true,
    intro: (line) => lines.push(line),
    warn: (warning) => warnings.push(warning),
  });
  const notifies = app.notifies && (await app.settings.isOn("notifications"));
  terminal.note(wentAway({ task, title: store.read(task)?.title ?? prompt, notifies }, worksIn));
  for (const line of lines) terminal.intro(line);
  for (const warning of warnings) terminal.warn(warning);
}
