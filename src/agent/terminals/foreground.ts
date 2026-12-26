import { basename } from "node:path";
import { SHELLS } from "~/agent/risk/inner-scripts.ts";

const PROGRAMS = new Set([
  ...["python", "ipython", "node", "bun", "deno", "irb", "ruby", "php", "lua", "julia", "ghci", "iex", "erl", "scala"],
  ...["psql", "mysql", "mariadb", "sqlite", "redis-cli", "mongosh", "bc", "gdb", "lldb"],
  ...["vi", "vim", "nvim", "view", "nano", "pico", "emacs", "less", "more", "man", "cat", "top", "htop"],
  ...["npm", "npx", "yarn", "pnpm"],
]);

const ELSEWHERE = new Set([
  ...["ssh", "autossh", "sshpass", "slogin", "sftp", "mosh-client"],
  ...["docker", "docker-compose", "podman", "podman-compose", "kubectl", "oc"],
]);
const MULTIPLEXERS = new Set(["tmux", "screen"]);
export type Running = { name: string; command: string };

export type Front = { kind: "program" } | { kind: "shell" | "multiplexer" | "elsewhere"; running: Running[] };

type Process = { pid: number; parent: number; group: number; foreground: number; command: string };

const LISTED = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(.*)$/;

export const COLUMNS = "pid=,ppid=,pgid=,tpgid=,command=";

function processesIn(listed: string) {
  return listed.split("\n").flatMap((line): Process[] => {
    const found = LISTED.exec(line);
    if (!found) return [];
    const [, pid, parent, group, foreground, command] = found;
    return [
      {
        pid: Number(pid),
        parent: Number(parent),
        group: Number(group),
        foreground: Number(foreground),
        command: command!,
      },
    ];
  });
}

function nameOf({ command }: Process) {
  const [first = ""] = command.split(" ");
  return basename(first)
    .toLowerCase()
    .replace(/[\d.]*:?$/, "");
}

function inFront(listed: string, leader: number) {
  const all = processesIn(listed);
  const supervisor = all.find((one) => one.pid === leader);
  if (!supervisor) return [];
  const watching = new Set(
    all.filter((one) => one.parent === leader && one.command === supervisor.command).map((one) => one.pid),
  );
  for (const found of watching) {
    for (const one of all) if (one.parent === found) watching.add(one.pid);
  }
  return all.filter((one) => one.group === supervisor.foreground && one.pid !== leader && !watching.has(one.pid));
}

export function frontOf(listed: string, leader: number): Front {
  const front = inFront(listed, leader);
  const running = front
    .map((one) => ({ name: nameOf(one), command: one.command }))
    .filter(({ name }) => !SHELLS.has(name));
  if (running.some(({ name }) => ELSEWHERE.has(name))) return { kind: "elsewhere", running };
  if (running.some(({ name }) => MULTIPLEXERS.has(name))) return { kind: "multiplexer", running };
  const innermost = front.filter((one) => !front.some((other) => other.parent === one.pid));
  const isProgram = innermost.length > 0 && innermost.every((one) => PROGRAMS.has(nameOf(one)));
  return isProgram ? { kind: "program" } : { kind: "shell", running };
}
