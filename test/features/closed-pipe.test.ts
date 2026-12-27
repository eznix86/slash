import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { useBackground } from "~test/support/background.ts";
import { finished } from "~test/support/project.ts";

const background = useBackground();

const TRACE = /EPIPE|^\s+at /m;

const GONE_BEFORE_THE_FIRST_WRITE =
  '{ while [ ! -e closed ]; do sleep 0.01; done; "$@"; echo $? > code; } | { exec 0<&-; : > closed; }';
const GONE_AFTER_ONE_LINE = '{ "$@"; echo $? > code; } | { head -n 1; exec 0<&-; : > closed; }';
const BOTH_STREAMS_GONE =
  '{ while [ ! -e closed ]; do sleep 0.01; done; "$@"; echo $? > code; } 2>&1 | { exec 0<&-; : > closed; }';

async function piped(pipeline: string, args: string[], script = "report") {
  const { command, env, folder } = background.project();
  await Bun.file(join(folder, "closed"))
    .delete()
    .catch(() => {});
  const child = Bun.spawn(["bash", "-c", pipeline, "bash", ...command, ...args], {
    cwd: folder,
    env: env(script),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const { stdout, stderr } = await finished(child);
  return { stdout, stderr, code: Number(await Bun.file(join(folder, "code")).text()) };
}

test("every command that prints a list or a page ends quietly with 141 when its reader is gone", async () => {
  await background.start("report");
  await background.ended(1);
  await background.project().run("report", ["hello"]);

  for (const args of [
    ["models"],
    ["sessions"],
    ["history"],
    ["tasks"],
    ["tasks", "read", "1"],
    ["machines"],
    ["memory"],
    ["todos"],
    ["settings"],
    ["--help"],
  ]) {
    const { stderr, code } = await piped(GONE_BEFORE_THE_FIRST_WRITE, args);

    expect({ args, code }).toEqual({ args, code: 141 });
    expect(stderr).not.toMatch(TRACE);
  }
}, 60_000);

test("a command that writes only to stderr ends quietly when that reader is gone", async () => {
  const { stderr, code } = await piped(BOTH_STREAMS_GONE, ["update"]);

  expect({ stderr, code }).toEqual({ stderr: "", code: 141 });
}, 30_000);

test("a run whose reader is gone stops as if interrupted, and its session goes on", async () => {
  const { stdout, stderr, code } = await piped(GONE_AFTER_ONE_LINE, ["explain", "this"], "talking");

  expect(stdout).toBe("first line\n");
  expect(stderr).not.toMatch(TRACE);
  expect(stderr).not.toContain("Interrupted");
  expect(code).toBe(141);
  expect(existsSync(join(background.project().folder, "worked"))).toBe(false);
  const next = await background.project().run("report", ["and", "then"]);
  expect(next.exitCode).toBe(0);
  expect(next.stdout).toBe("small has seen 2: and then\n");
}, 30_000);
