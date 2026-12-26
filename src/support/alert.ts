export type Alert = { title: string; line: string };

export type Notifier = (alert: Alert) => void;

export function osascriptCommand({ title, line }: Alert) {
  const script = ["on run argv", "display notification (item 2 of argv) with title (item 1 of argv)", "end run"];
  return ["osascript", ...script.flatMap((statement) => ["-e", statement]), "--", title, line];
}

export function notifySendCommand({ title, line }: Alert) {
  const body = line.replaceAll("\\", "\\\\").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return ["notify-send", "--app-name=slash", "--", title, body];
}

const notifierBy =
  (commandFor: (alert: Alert) => string[]): Notifier =>
  (alert) => {
    try {
      Bun.spawn(commandFor(alert), { stdio: ["ignore", "ignore", "ignore"], detached: true }).unref();
    } catch {
      return;
    }
  };

const NOTIFIERS: Partial<Record<NodeJS.Platform, Notifier>> = {
  darwin: notifierBy(osascriptCommand),
  linux: notifierBy(notifySendCommand),
};

export const platformNotifier = NOTIFIERS[process.platform];
