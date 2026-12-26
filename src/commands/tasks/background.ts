import { modelForRun } from "~/agent/model-for-run.ts";
import type { App } from "~/app.ts";
import type { Action } from "~/commands/command-line/action.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { oneLine } from "~/console/rendering/one-line.ts";
import { startTask } from "~/tasks/start-task.ts";
import { openTaskStore } from "~/tasks/store.ts";

const LONGEST_TITLE = 60;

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
  const where = worksIn === "copy" ? "in its own copy of the project" : "in this folder";
  const title = cut(oneLine(clean(store.read(task)?.title ?? prompt)), LONGEST_TITLE);
  terminal.note(`Task ${task} works ${where}: ${title} · ${COMMAND_NAME} tasks to look`);
  for (const line of lines) terminal.intro(line);
  for (const warning of warnings) terminal.warn(warning);
}
