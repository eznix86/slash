import { modelForRun } from "~/agent/model-for-run.ts";
import type { App } from "~/app.ts";
import type { Action } from "~/commands/command-line/action.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { startTask } from "~/tasks/start-task.ts";
import { openTaskStore } from "~/tasks/store.ts";

export async function backgroundCommand(app: App, action: Extract<Action, { kind: "background" }>) {
  const { terminal } = app;
  const { prompt, place } = action;
  const model = await modelForRun(app, action.requestedModel);
  const lines: string[] = [];
  const warnings: string[] = [];
  const task = await startTask(openTaskStore(app.home), {
    folder: process.cwd(),
    place,
    model,
    prompt,
    intro: (line) => lines.push(line),
    warn: (warning) => warnings.push(warning),
  });
  terminal.note(`Task ${task} started · ${COMMAND_NAME} tasks`);
  for (const line of lines) terminal.intro(line);
  for (const warning of warnings) terminal.warn(warning);
}
