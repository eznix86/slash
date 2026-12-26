export type Alert = { title: string; line: string };

export type Notifier = (alert: Alert) => void;

export function osascriptCommand({ title, line }: Alert) {
  const script = ["on run argv", "display notification (item 2 of argv) with title (item 1 of argv)", "end run"];
  return ["osascript", ...script.flatMap((statement) => ["-e", statement]), "--", title, line];
}

export const macNotifier: Notifier = (alert) => {
  try {
    Bun.spawn(osascriptCommand(alert), { stdio: ["ignore", "ignore", "ignore"], detached: true }).unref();
  } catch {
    return;
  }
};
