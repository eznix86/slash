import type { Provider } from "@earendil-works/pi-ai/models";
import { type App, type AppOptions, openApp } from "~/app.ts";
import { agentHost } from "~/commands/host/agent-host.ts";
import { backgroundCommand } from "~/commands/tasks/background.ts";
import { chatCommand } from "~/commands/chat/chat.ts";
import { choiceWhenBusy } from "~/commands/chat/busy-choice.ts";
import { compactCommand } from "~/commands/compaction/compact.ts";
import { staysOpen } from "~/commands/chat/chat-by-default.ts";
import type { Action } from "~/commands/command-line/action.ts";
import { HELP, readAction } from "~/commands/command-line/command-line.ts";
import { helpPage } from "~/commands/command-line/help.ts";
import { announceEnded } from "~/commands/tasks/ended-tasks.ts";
import { machinesCommand } from "~/commands/machines.ts";
import { memoryCommand } from "~/commands/stored/memory.ts";
import { startedFirst } from "~/commands/first-start.ts";
import { modelsCommand } from "~/commands/models.ts";
import { sandboxCommand } from "~/commands/sandbox/sandbox.ts";
import { settingsCommand } from "~/commands/settings/settings.ts";
import { readPipedText } from "~/commands/command-line/piped-text.ts";
import { promptCommand } from "~/commands/run/prompt.ts";
import { providersCommand } from "~/commands/providers.ts";
import { setupCommand } from "~/commands/setup.ts";
import { historyCommand } from "~/commands/sessions/history.ts";
import { cronCommand, removeScheduleCommand } from "~/commands/schedules/cron.ts";
import { deleteSessionCommand, sessionsCommand } from "~/commands/sessions/sessions.ts";
import { readTaskCommand, stopTaskCommand, tasksCommand } from "~/commands/tasks/tasks.ts";
import { todosCommand } from "~/commands/stored/todos.ts";
import { undoCommand } from "~/commands/undo.ts";
import { updateCommand } from "~/commands/updates/update.ts";
import { usageCommand } from "~/commands/sessions/usage.ts";
import { openHome } from "~/config/home.ts";
import { type ModelChoice, openSettings } from "~/config/settings.ts";
import { drawLogo } from "~/console/logo.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { createTerminal } from "~/console/terminal.ts";
import type { Notifier } from "~/support/alert.ts";
import { CLOSED_PIPE_EXIT, endQuietlyOnClosedPipe, isPipeClosed } from "~/support/closed-pipe.ts";
import { Departed, describeFailure, Interrupted } from "~/support/interrupt.ts";
import { type Clock, systemClock } from "~/support/clock.ts";
import { HOST_FLAG } from "~/tasks/start-host.ts";
import { keepRunningProgram, runningProgram } from "~/updates/programs.ts";
import { version } from "~root/package.json";

export type CliOptions = {
  argv: string[];
  providers: readonly Provider[];
  defaultModel: ModelChoice;
  judgeTable?: AppOptions["judgeTable"];
  mainTable?: AppOptions["mainTable"];
  inspectFrom?: AppOptions["inspectFrom"];
  offeredJudges?: AppOptions["offeredJudges"];
  clock?: Clock;
  notifier?: Notifier;
  release?: string;
};

function helpFor({ isTTY, columns }: NodeJS.WriteStream) {
  if (!isTTY) return HELP;
  return helpPage({ columns: columns || 80, palette: createPalette(process.env) });
}

export async function runCli(options: CliOptions): Promise<number> {
  const { argv, providers, defaultModel, clock = systemClock, notifier, release } = options;
  const { judgeTable, offeredJudges, mainTable, inspectFrom } = options;
  const terminal = createTerminal();
  try {
    const [flag, socket] = argv;
    if (flag === HOST_FLAG && socket !== undefined) {
      const home = await openHome();
      if (release !== undefined) keepRunningProgram(runningProgram, home.directory, version);
      const hosted = { home, providers, defaultModel, judgeTable, inspectFrom, terminal, clock, notifier };
      await agentHost(hosted, socket);
      return 0;
    }
    endQuietlyOnClosedPipe(process.stdout, process.stderr);
    const readPiped = () => readPipedText(() => terminal.note("Waiting for the piped text to end"));
    const action = await readAction(argv, { readPiped, stdinIsTerminal: process.stdin.isTTY === true });
    if (action.kind === "misused") {
      if (action.reason) terminal.fail(action.reason);
      else process.stderr.write(helpFor(process.stderr));
      return 1;
    }
    if (action.kind === "version") {
      process.stdout.write(`${version}\n`);
      return 0;
    }
    const home = await openHome();
    const settings = openSettings(home.settingsFile, home.settingsLockFile);
    terminal.setMotion(await settings.isOn("motion").catch(() => true));
    if (readsKeys(action)) await terminal.askBackground();
    if (terminal.isInteractive && process.stdout.isTTY) announceEnded(home, terminal);
    const judging = { judgeTable, offeredJudges, mainTable, inspectFrom };
    const app = () => openApp({ home, providers, defaultModel, ...judging, terminal, clock, notifier, release });
    if (action.kind === "help") {
      if (argv.length === 0 && (await startedFirst(app()))) return 0;
      const banner = process.stdout.isTTY ? `${drawLogo(process.env)}\nslash ${version}\n\n` : "";
      process.stdout.write(`${banner}${helpFor(process.stdout)}`);
      return 0;
    }

    await runCommand(app(), action);
    return 0;
  } catch (error) {
    if (error instanceof Departed) {
      terminal.note(error.message);
      return 0;
    }
    if (isPipeClosed()) return CLOSED_PIPE_EXIT;
    terminal.fail(describeFailure(error));
    return error instanceof Interrupted ? 130 : 1;
  } finally {
    await terminal.awaitLateAnswer();
  }
}

function readsKeys(action: Exclude<Action, { kind: "version" | "misused" }>) {
  switch (action.kind) {
    case "prompt":
    case "chat":
    case "models":
    case "sessions":
    case "tasks":
    case "cron":
    case "memory":
    case "providers":
    case "setup":
      return true;
    case "settings":
      return action.setting === undefined;
    case "sandbox":
      return true;
    case "todos":
    case "machines":
      return action.change === undefined;
    case "undo":
      return !action.isConfirmed;
    case "help":
    case "shell":
    case "compact":
    case "history":
    case "usage":
    case "update":
    case "background":
    case "removeSchedule":
    case "deleteSession":
    case "readTask":
    case "stopTask":
      return false;
    default:
      return action satisfies never;
  }
}

function runCommand(app: App, action: Exclude<Action, { kind: "help" | "version" | "misused" }>): Promise<void> {
  switch (action.kind) {
    case "prompt":
      return unlessBusy(app, action, (next) => promptOrChat(app, next));
    case "shell":
      return unlessBusy(app, action, (next) => promptCommand(app, next));
    case "chat":
      return unlessBusy(app, action, (next) => chatCommand(app, next));
    case "models":
      return modelsCommand(app);
    case "compact":
      return compactCommand(app, action);
    case "settings":
      return settingsCommand(app, action);
    case "sandbox":
      return sandboxCommand(app, action);
    case "sessions":
      return sessionsCommand(app, action);
    case "history":
      return historyCommand(app, action);
    case "usage":
      return usageCommand(app, action);
    case "todos":
      return todosCommand(app, action);
    case "undo":
      return undoCommand(app, action);
    case "memory":
      return memoryCommand(app, action);
    case "machines":
      return machinesCommand(app, action);
    case "deleteSession":
      return deleteSessionCommand(app, action);
    case "providers":
      return providersCommand(app);
    case "setup":
      return setupCommand(app);
    case "update":
      return updateCommand(app);
    case "background":
      return backgroundCommand(app, action);
    case "tasks":
      return tasksCommand(app);
    case "cron":
      return cronCommand(app);
    case "removeSchedule":
      return removeScheduleCommand(app, action);
    case "readTask":
      return readTaskCommand(app, action);
    case "stopTask":
      return stopTaskCommand(app, action);
  }
}

async function unlessBusy<Asked extends Extract<Action, { kind: "prompt" | "chat" | "shell" }>>(
  app: App,
  action: Asked,
  run: (chosen: Asked) => Promise<void>,
) {
  const chosen = await choiceWhenBusy(app, action);
  if (chosen) await run(chosen);
}

async function promptOrChat(app: App, action: Extract<Action, { kind: "prompt" }>) {
  if (await staysOpen(app, action)) return chatCommand(app, { ...action, kind: "chat" });
  return promptCommand(app, action);
}
