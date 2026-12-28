import {
  appIn,
  buildApp,
  forgetBuild,
  hasFailed,
  isBuilt,
  isOutdated,
  markFailed,
  type Build,
} from "~/support/notifier-app.ts";
import { logoIn } from "~/support/notifier-logo.ts";

export type Alert = { title: string; line: string };

export type Notifier = (alert: Alert) => void;

export type Programs = {
  send: (command: string[]) => void;
  open: (command: string[]) => Promise<number>;
  build: Build;
};

const OPEN_LIMIT_MS = 5_000;
const BUILD_LIMIT_MS = 10_000;

export function osascriptCommand({ title, line }: Alert) {
  const script = ["on run argv", "display notification (item 2 of argv) with title (item 1 of argv)", "end run"];
  return ["osascript", ...script.flatMap((statement) => ["-e", statement]), "--", title, line];
}

export function openCommand(app: string, { title, line }: Alert) {
  return ["open", "-g", "-n", app, "--args", title, line];
}

export function notifySendCommand({ title, line }: Alert, icon?: string) {
  const body = line.replaceAll("\\", "\\\\").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const shown = icon === undefined ? [] : [`--icon=${icon}`];
  return ["notify-send", "--app-name=slash", ...shown, "--", title, body];
}

export const programs: Programs = {
  send(command) {
    try {
      Bun.spawn(command, { stdio: ["ignore", "ignore", "ignore"], detached: true }).unref();
    } catch {
      return;
    }
  },
  async open(command) {
    try {
      const child = Bun.spawn(command, {
        stdio: ["ignore", "ignore", "ignore"],
        detached: true,
        timeout: OPEN_LIMIT_MS,
      });
      return await child.exited;
    } catch {
      return 1;
    }
  },
  async build(command) {
    const child = Bun.spawn(command, {
      stdio: ["ignore", "pipe", "ignore"],
      detached: true,
      timeout: BUILD_LIMIT_MS,
    });
    const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    if (code !== 0) throw new Error(`${command[0]} exited with ${code}`);
    return output;
  },
};

export function appNotifier(folder: string, runner: Programs = programs): Notifier {
  let state: "usable" | "building" | "failed" = "usable";
  const plain = (alert: Alert) => runner.send(osascriptCommand(alert));
  const opened = async (alert: Alert) => (await runner.open(openCommand(appIn(folder), alert))) === 0;
  const reopen = async (alert: Alert) => {
    if (await opened(alert)) return;
    state = "failed";
    forgetBuild(folder);
    plain(alert);
  };
  const buildThenOpen = async (alert: Alert, { isUpdate }: { isUpdate: boolean }) => {
    const isBuiltNow = await buildApp(folder, runner.build).then(
      () => true,
      () => false,
    );
    state = "usable";
    if (isBuiltNow && (await opened(alert))) return;
    state = "failed";
    markFailed(folder);
    if (isUpdate) plain(alert);
  };
  return (alert) => {
    if (state !== "usable") return plain(alert);
    if (isBuilt(folder)) return void reopen(alert);
    if (hasFailed(folder)) return plain(alert);
    const isUpdate = isOutdated(folder);
    state = "building";
    if (!isUpdate) plain(alert);
    void buildThenOpen(alert, { isUpdate });
  };
}

export function logoNotifier(folder: string, runner: Programs = programs): Notifier {
  return (alert) => runner.send(notifySendCommand(alert, logoIn(folder)));
}

const NOTIFIERS: Partial<Record<NodeJS.Platform, (folder: string) => Notifier>> = {
  darwin: appNotifier,
  linux: logoNotifier,
};

export function platformNotifier(folder: () => string): Notifier | undefined {
  const notifierIn = NOTIFIERS[process.platform];
  if (!notifierIn) return undefined;
  let made: Notifier | undefined;
  return (alert) => (made ??= notifierIn(folder()))(alert);
}
