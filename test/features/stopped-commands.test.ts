import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createProject, readUntil } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);

test("a command stopped with Ctrl+C is shown as stopped, not as a failure", async () => {
  const project = await createProject();
  try {
    expect(project.env("sleeping").SLASH_HOME).toBe(project.home);
    const run = startInTerminal(project, ["wait"], { FAUX_SCRIPT: "sleeping" });
    while (!existsSync(join(project.folder, "pids"))) await Bun.sleep(20);
    await run.shows("Running");
    run.type("\x03\x03");
    expect(await run.child.exited).toBe(130);
    expect(run.display()).toContain("● Stopped echo $$ > pids; sleep 600");
    expect(run.display()).not.toContain("Couldn't");
    expect(run.display()).not.toContain("aborted");
  } finally {
    await project.remove();
  }
});

test("a stopped command says stopped without a terminal too", async () => {
  const project = await createProject();
  try {
    expect(project.env("sleeping").SLASH_HOME).toBe(project.home);
    const child = project.start("sleeping", ["wait"]);
    while (!existsSync(join(project.folder, "pids"))) await Bun.sleep(20);
    const [announced, rest] = child.stderr.tee();
    await readUntil(announced, "tool bash");
    child.kill("SIGINT");
    const stderr = await new Response(rest).text();
    expect(await child.exited).toBe(130);
    expect(stderr).toContain("bash stopped\n");
    expect(stderr).not.toContain("failed");
  } finally {
    await project.remove();
  }
});
