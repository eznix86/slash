import { fstatSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { homeDirectory } from "~/config/home.ts";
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
  return { name: tabName(process.env, terminal), machine: machineId(), shell: { pid, start } };
}

function machineId() {
  try {
    return readFileSync(join(homeDirectory(), "device-id"), "utf8");
  } catch {
    return "";
  }
}

const isThisMachine = (machine: string) => machine === "" || machine === machineId() || machine === hostname();

function tabName(env: NodeJS.ProcessEnv, terminal: number) {
  const named = NAMED_BY.flatMap((variable) => (env[variable] ? [`${variable}=${env[variable]}`] : []));
  return named.length > 0 ? named.join(" ") : `tty ${fstatSync(terminal).rdev}`;
}

export function isSameTab(one: Tab, other: Tab) {
  if (one.shell.pid !== other.shell.pid || one.shell.start !== other.shell.start) return false;
  return one.shell.start !== "" || (one.name === other.name && one.machine === other.machine);
}

export function livingTabs<Seen extends SeenTab>(tabs: readonly Seen[], now = Date.now()) {
  const starts = startsOf(tabs.map((tab) => tab.shell.pid));
  return tabs.filter((tab) => {
    const start = starts.get(tab.shell.pid);
    if (start !== undefined && start === tab.shell.start) return true;
    const isRecent = now - tab.used < UNSURE_FOR_MS;
    if (!isThisMachine(tab.machine)) return isRecent;
    if (start !== undefined && tab.shell.start !== "") return false;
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

const READ_AGAIN_AFTER_MS = 1000;

const read = new Map<number, { start?: string; at: number }>();

function startsOf(pids: number[]) {
  const now = performance.now();
  const stale = pids.filter((pid) => now - (read.get(pid)?.at ?? -Infinity) >= READ_AGAIN_AFTER_MS);
  if (stale.length > 0) {
    const starts = process.platform === "linux" ? startsInProc(stale) : startsFromPs(stale);
    for (const pid of stale) read.set(pid, { start: starts.get(pid), at: now });
  }
  return new Map(
    pids.flatMap((pid): [number, string][] => {
      const start = read.get(pid)?.start;
      return start === undefined ? [] : [[pid, start]];
    }),
  );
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

export const shellStart = (pid: number) => startsOf([pid]).get(pid) ?? "";
