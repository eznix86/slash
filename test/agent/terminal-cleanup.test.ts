import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Listing, startPty, supervisedBy } from "~/agent/terminals/pty.ts";

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "cleanup-"));
  await mkdir(join(folder, "bin"));
  await fake("ps", 'case "$*" in *"-p "*) echo "$OWN_TTY" ;; *) cat "$LISTED" ;; esac');
  await fake("kill", 'echo "$*" >>"$KILLED"\n[ "$1" != -0 ]');
});
afterEach(() => rm(folder, { recursive: true, force: true }));

async function fake(name: string, body: string) {
  const path = join(folder, "bin", name);
  await Bun.write(path, `#!/bin/sh\n${body}\n`);
  await chmod(path, 0o755);
}

const LISTED = ["900001 1 ttys999", "900002 1 ??", "900003 1 ttys998", "900004 1", "900005 1 ?"];

async function cleanUp(tty: string, listing: Listing = { kind: "ps" }) {
  const [killed, ran, listed] = ["killed", "ran", "listed"].map((name) => join(folder, name)) as [
    string,
    string,
    string,
  ];
  await Bun.write(listed, `${LISTED.join("\n")}\n`);
  const env = {
    PATH: `${join(folder, "bin")}:/usr/bin:/bin`,
    HOME: folder,
    OWN_TTY: tty,
    KILLED: killed,
    LISTED: listed,
  };
  const ownSession =
    listing.kind === "procfs"
      ? `for f in '${listing.folder}'/*/stat; do s=$(<"$f"); printf '%s\\n' "\${s//500/$$}" >"$f"; done`
      : "";
  const script = `enable -n kill\n${ownSession}\n${supervisedBy(listing)}`;
  const child = Bun.spawn(["/bin/bash", "-c", script, "bash", "touch", ran], {
    env,
    stdout: "ignore",
    stderr: "pipe",
  });
  const code = await child.exited;
  const signalled = existsSync(killed) ? readFileSync(killed, "utf8") : "";
  return { code, hasRun: existsSync(ran), signalled };
}

test.each(["??", "?", ""])("with the terminal %j nothing is run and nothing is signalled", async (tty) => {
  expect(await cleanUp(tty)).toEqual({ code: 1, hasRun: false, signalled: "" });
});

test("only the processes of the own terminal are signalled", async () => {
  const { code, hasRun, signalled } = await cleanUp("ttys999");
  expect({ code, hasRun }).toEqual({ code: 0, hasRun: true });
  expect(signalled).toContain("-HUP 900001\n");
  for (const other of ["900002", "900003", "900004", "900005"]) expect(signalled).not.toContain(other);
});

async function procfs(ownTerminal: number) {
  const proc = join(folder, "proc");
  const stat = (pid: number, state: string, session: number, terminal: number) =>
    `${pid} (a b) c) ${state} 1 ${pid} ${session} ${terminal} -1 0\n`;
  await Bun.write(join(proc, "self", "stat"), stat(500, "S", 500, ownTerminal));
  for (const [pid, state, session, terminal] of [
    [900001, "S", 500, 34816],
    [900002, "S", 500, 0],
    [900003, "S", 501, 34816],
    [900004, "Z", 500, 34816],
  ] as const) {
    await Bun.write(join(proc, String(pid), "stat"), stat(pid, state, session, terminal));
  }
  return { kind: "procfs", folder: proc } as const;
}

test("read from procfs, without a terminal nothing is run and nothing is signalled", async () => {
  expect(await cleanUp("", await procfs(0))).toEqual({ code: 1, hasRun: false, signalled: "" });
});

test("read from procfs, the running processes of the own session are signalled, also after a hangup", async () => {
  const { code, hasRun, signalled } = await cleanUp("", await procfs(34816));
  expect({ code, hasRun }).toEqual({ code: 0, hasRun: true });
  expect(signalled).toContain("-HUP 900001 900002\n");
  for (const other of ["900003", "900004"]) expect(signalled).not.toContain(other);
});

test("read from procfs, in a session that another process leads nothing is run and nothing is signalled", async () => {
  const listing = await procfs(34816);
  await Bun.write(join(listing.folder, "self", "stat"), "7 (x) S 1 7 7 34816 -1 0\n");
  expect(await cleanUp("", listing)).toEqual({ code: 1, hasRun: false, signalled: "" });
});

test("the supervisor needs no temporary file, which a here-string takes before bash 5.1", async () => {
  expect(supervisedBy(await procfs(34816))).not.toContain("<<");
});

test.skipIf(process.platform === "linux")("on macOS the supervisor leads a session of its own terminal", async () => {
  const output: Uint8Array[] = [];
  const size = { columns: 80, rows: 24 };
  const line = "ps -o stat= -p $PPID";
  await startPty({ line, cwd: folder, size, onOutput: (chunk) => output.push(chunk) }).ended;
  expect(Buffer.concat(output).toString().trim()).toMatch(/^S\S*s/);
});
