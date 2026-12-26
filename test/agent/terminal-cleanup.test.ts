import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SUPERVISED } from "~/agent/terminals/pty.ts";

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

async function cleanUp(tty: string) {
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
  const child = Bun.spawn(["/bin/bash", "-c", `enable -n kill\n${SUPERVISED}`, "bash", "touch", ran], {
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
