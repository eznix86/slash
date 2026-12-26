import { expect, test } from "bun:test";
import { frontOf } from "~/agent/terminals/foreground.ts";

const OWN = "/bin/bash -c supervised bash /bin/sh";

type Listed = [pid: number, parent: number, group: number, command: string];

function listed(front: number, processes: Listed[]) {
  const supervised: Listed[] = [[10, 1, 10, OWN], [11, 10, 10, OWN], [12, 11, 10, "sleep 0.5"], ...processes];
  return supervised
    .map(([pid, parent, group, command]) => `  ${pid} ${parent} ${group} ${front} ${command}`)
    .join("\n");
}

test.each<[string, Listed[]]>([
  [
    "a REPL that a shell runs",
    [
      [20, 10, 20, "/bin/zsh -i"],
      [30, 20, 30, "python3.12 -q"],
    ],
  ],
  ["a REPL under its framework name", [[20, 10, 30, "/opt/Python.app/Contents/MacOS/Python"]]],
  [
    "a program that a script runs",
    [
      [20, 10, 30, "/bin/sh -c echo; vim x"],
      [30, 20, 30, "vim x"],
    ],
  ],
])("%s reads what is typed itself", (_name, processes) => {
  expect(frontOf(listed(30, processes), 10).kind).toBe("program");
});

test.each<[string, Listed[]]>([
  ["a shell at its prompt", [[30, 10, 30, "-zsh"]]],
  ["a program nobody knows", [[30, 10, 30, "frobnicate"]]],
  [
    "a pipe into a shell",
    [
      [30, 10, 30, "cat"],
      [31, 10, 30, "sh"],
    ],
  ],
  [
    "a shell that a REPL started",
    [
      [30, 10, 30, "python3"],
      [31, 30, 30, "sh -c rm"],
    ],
  ],
  ["a terminal with nothing in front", []],
])("%s is read as a shell", (_name, processes) => {
  expect(frontOf(listed(30, processes), 10).kind).toBe("shell");
});

test.each<[string, string, Listed[]]>([
  ["elsewhere", "ssh", [[30, 10, 30, "ssh host -p 22"]]],
  ["elsewhere", "a container", [[30, 10, 30, "docker exec -it web sh"]]],
  [
    "elsewhere",
    "ssh that runs a helper",
    [
      [30, 10, 30, "ssh host"],
      [31, 30, 30, "nc host 22"],
    ],
  ],
  ["multiplexer", "tmux", [[30, 10, 30, "tmux attach"]]],
  ["multiplexer", "tmux on Linux", [[30, 10, 30, "tmux: client"]]],
  ["multiplexer", "screen", [[30, 10, 30, "SCREEN -r"]]],
])("%s is in front with %s", (kind, _name, processes) => {
  expect(frontOf(listed(30, processes), 10).kind).toBe(kind as "elsewhere");
});
