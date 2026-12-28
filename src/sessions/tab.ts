import { fstatSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { isJobOfAShell, sessionLeader } from "~/support/foreground.ts";
import { hasCode } from "~/support/files.ts";

const NAMED_BY = [
  "TMUX_PANE",
  "ZELLIJ_PANE_ID",
  "REX_BLOCK",
  "WEZTERM_PANE",
  "KITTY_WINDOW_ID",
  "WT_SESSION",
  "ITERM_SESSION_ID",
  "TERM_SESSION_ID",
];

const UNSURE_FOR_MS = 12 * 60 * 60 * 1000;

export type Tab = { name: string; machine: string; shell: { pid: number; start: string } };

export type SeenTab = Tab & { used: number };

let found: { tab: Tab | undefined } | undefined;

export function currentTab() {
  found ??= { tab: findTab() };
  return found.tab;
}

function findTab(): Tab | undefined {
  const terminal = [0, 2].find((descriptor) => isJobOfAShell(descriptor));
  const pid = terminal === undefined ? undefined : sessionLeader();
  if (terminal === undefined || pid === undefined) return undefined;
  const start = startsOf([pid]).get(pid) ?? "";
  return { name: tabName(process.env, terminal), machine: hostname(), shell: { pid, start } };
}

function tabName(env: NodeJS.ProcessEnv, terminal: number) {
  const named = NAMED_BY.flatMap((variable) => (env[variable] ? [`${variable}=${env[variable]}`] : []));
  return named.length > 0 ? named.join(" ") : `tty ${fstatSync(terminal).rdev}`;
}

export function isSameTab(one: Tab, other: Tab) {
  return (
    one.name === other.name &&
    one.machine === other.machine &&
    one.shell.pid === other.shell.pid &&
    one.shell.start === other.shell.start
  );
}

export function livingTabs<Seen extends SeenTab>(tabs: readonly Seen[], now = Date.now()) {
  const here = hostname();
  const starts = startsOf(tabs.filter((tab) => tab.machine === here).map((tab) => tab.shell.pid));
  return tabs.filter((tab) => {
    const isRecent = now - tab.used < UNSURE_FOR_MS;
    if (tab.machine !== here) return isRecent;
    const start = starts.get(tab.shell.pid);
    if (start !== undefined && tab.shell.start !== "") return start === tab.shell.start;
    return isRunning(tab.shell.pid) && isRecent;
  });
}

function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return hasCode(error, "EPERM");
  }
}

function startsOf(pids: number[]) {
  if (pids.length === 0) return new Map<number, string>();
  return process.platform === "linux" ? startsInProc(pids) : startsFromPs(pids);
}

function startsInProc(pids: number[]) {
  return new Map(
    pids.flatMap((pid): [number, string][] => {
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
        const start = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
        return start ? [[pid, start]] : [];
      } catch {
        return [];
      }
    }),
  );
}

function startsFromPs(pids: number[]) {
  const { stdout } = Bun.spawnSync(["/bin/ps", "-o", "pid=,lstart=", "-p", pids.join(",")], {
    env: { LC_ALL: "C", TZ: "UTC0" },
  });
  return new Map(
    stdout
      .toString()
      .split("\n")
      .flatMap((line): [number, string][] => {
        const [, pid, start] = /^\s*(\d+)\s+(.+?)\s*$/.exec(line) ?? [];
        return pid && start ? [[Number(pid), start]] : [];
      }),
  );
}
