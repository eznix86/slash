import { afterEach, beforeEach, expect, test } from "bun:test";
import { createProject, finished, readUntil } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";
import { longAnswer } from "~test/support/texts.ts";
import { version } from "~root/package.json";

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

test("a run continues the newest session, and --new starts another", async () => {
  expect((await project.run("report", ["first"])).stdout).toBe("small has seen 1: first\n");
  expect((await project.run("report", ["second"])).stdout).toBe("small has seen 2: second\n");
  expect((await project.run("report", ["--new", "third"])).stdout).toBe("small has seen 1: third\n");
  expect((await project.run("report", ["fourth"])).stdout).toBe("small has seen 2: fourth\n");
  expect(await project.sessions()).toHaveLength(2);
}, 30_000);

test("--model applies to a continued session, and the default returns without it", async () => {
  await project.run("report", ["first"]);
  expect((await project.run("report", ["--model", "big", "second"])).stdout).toBe("big has seen 2: second\n");
  expect((await project.run("report", ["third"])).stdout).toBe("small has seen 3: third\n");

  const unknown = await project.run("report", ["--model", "nope", "fourth"]);
  expect(unknown.exitCode).toBe(1);
  expect(unknown.stderr).toContain("/: Unknown model: nope");
}, 30_000);

test("piped text follows the prompt words after a blank line", async () => {
  const child = Bun.spawn([...project.command, "explain", "this"], {
    cwd: project.folder,
    env: project.env("report"),
    stdin: new Blob(["some piped text\n"]),
    stdout: "pipe",
    stderr: "pipe",
  });
  expect((await finished(child)).stdout).toBe("small has seen 1: explain this\n\nsome piped text\n");
});

test("stdout holds exactly the answer across tool turns, and tool lines go to stderr", async () => {
  const { stdout, stderr, exitCode } = await project.run("tools", ["look around"]);
  expect(exitCode).toBe(0);
  expect(stdout).toBe(`${longAnswer}\nNow a failing one.\n${longAnswer}\n`);
  expect(stderr).toContain("tool bash echo tool-ran\n");
  expect(stderr).toContain("tool bash exit 3\n");
  expect(stderr).toContain("bash failed: Command exited with code 3\n");
  expect(stderr).not.toContain("\x1b[");
}, 30_000);

test("piped stdout leaves out what a failed attempt had streamed", async () => {
  const { stdout, stderr, exitCode } = await project.run("retry", ["go"]);
  expect(exitCode).toBe(0);
  expect(stdout).toBe("the second attempt\n");
  expect(stderr).toContain("warning: Retrying after: overloaded_error");
}, 30_000);

test("-v and --version print the version of package.json and nothing else", async () => {
  for (const flag of ["-v", "--version"]) {
    const { stdout, stderr, exitCode } = await project.run("report", [flag]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: `${version}\n`, stderr: "", exitCode: 0 });
  }
}, 20_000);

test("a command word and --help run without waiting for an open pipe", async () => {
  for (const argv of [["help"], ["--help"], ["models"]]) {
    const child = Bun.spawn([...project.command, ...argv], {
      cwd: project.folder,
      env: project.env("report"),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const exit = await Promise.race([child.exited, Bun.sleep(3000).then(() => "still waiting")]);
    child.kill("SIGKILL");
    expect(exit).toBe(0);
  }
}, 20_000);

test("a prompt says that it waits for a pipe that stays open, then answers with the piped text", async () => {
  const child = Bun.spawn([...project.command, "hello"], {
    cwd: project.folder,
    env: project.env("report"),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const { value } = await child.stderr.getReader().read();
  expect(new TextDecoder().decode(value)).toBe("Waiting for the piped text to end\n");
  child.stdin.write("late text");
  await child.stdin.end();
  expect(await new Response(child.stdout).text()).toContain("hello\n\nlate text");
  expect(await child.exited).toBe(0);
}, 20_000);

test("a failed run exits 1 with one line and no stack trace", async () => {
  const { stdout, stderr, exitCode } = await project.run("fail", ["go"]);
  expect(exitCode).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toEndWith("/: Run failed (model_error): the model is gone\n");
  expect(stderr).not.toContain("    at ");
});

test("a run killed with SIGKILL mid-answer is resumed by the next one", async () => {
  const killed = startInTerminal(project, ["count"], { FAUX_SCRIPT: "slow" });
  await killed.shows("token20 ");
  expect(killed.screen()).not.toContain("token1999");
  killed.child.kill("SIGKILL");
  await killed.child.exited;

  const { stdout, stderr, exitCode } = await project.run("resumed", ["and then?"]);
  expect(exitCode).toBe(0);
  expect(stdout).toBe("resumed answer\nnew answer\n");
  expect(stderr).toContain("Resuming the unfinished run");
  expect(await project.sessions()).toHaveLength(1);
}, 60_000);

test("a second run in the same folder fails at once while the first works", async () => {
  const first = project.start("hang", ["wait"]);
  try {
    await readUntil(first.stderr, "model called");
    const second = await project.run("report", ["me too"]);
    expect(second.exitCode).toBe(1);
    expect(second.stderr).toContain(`/: Another run is already working in ${project.folder}`);
  } finally {
    first.kill("SIGKILL");
    await first.exited;
  }
});

test("SIGINT aborts the run, exits 130 and leaves nothing to resume", async () => {
  const child = project.start("hang", ["wait"]);
  await readUntil(child.stderr, "model called");
  child.kill("SIGINT");
  expect(await child.exited).toBe(130);

  const next = await project.run("report", ["again"]);
  expect(next.stdout).toBe("small has seen 2: again\n");
  expect(next.stderr).not.toContain("Resuming");
}, 30_000);

test("empty piped input without words puts the usage on stderr", async () => {
  const { stdout, stderr, exitCode } = await project.run("report", []);
  expect(exitCode).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toStartWith("Usage: / [options] <prompt>");
});

test("an unknown flag is an error", async () => {
  const { stderr, exitCode } = await project.run("report", ["--yolo", "go"]);
  expect(exitCode).toBe(1);
  expect(stderr).toBe("/: unknown option '--yolo'\n");
});
