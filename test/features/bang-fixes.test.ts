import { expect, setDefaultTimeout, test } from "bun:test";
import { heard, lingering, shown, started } from "~test/support/bang.ts";
import { finished, project, release, start } from "~test/support/steering-run.ts";

setDefaultTimeout(30_000);

const gate = "while [ ! -f go ] && [ $SECONDS -lt 20 ]; do sleep 0.05; done";

async function chat(script = "report") {
  const run = start(script, ["-i"]);
  await run.shows("Ask anything");
  return run;
}

test("nothing is painted over a command that has the terminal", async () => {
  const run = await chat();
  run.type("!printf 'be%s' gin; sleep 0.7; printf 'e%s' nd\r");
  await run.shows("begin", 2);
  run.child.kill("SIGCONT");
  await run.shows("end");
  const raw = run.raw();
  expect(raw.slice(raw.lastIndexOf("begin") + "begin".length, raw.lastIndexOf("end"))).toBe("");
  run.child.kill("SIGKILL");
});

test("a pasted text of several lines is a prompt, not a command", async () => {
  const run = await chat();
  run.type("\x1b[200~!touch pasted\ntouch more\x1b[201~\r");
  await run.shows("has seen 1");
  expect(await Bun.file(`${project.folder}/pasted`).exists()).toBe(false);
  run.child.kill("SIGKILL");
});

test("a command that was not sent is not joined with the text given back beside it", async () => {
  const run = start("doomed", ["-i", "go"]);
  await run.shows("Thinking");
  run.type("/");
  await run.shows("esc close");
  run.type("prose\r");
  await run.shows("· queued");
  run.type("!touch joined");
  await run.shows("enter run");
  await release();
  await run.shows("Not run: !touch joined");
  await shown(run, "› prose");
  expect(run.display()).toEndWith("› prose");
  run.child.kill("SIGKILL");
});

test("ctrl+c counts although enter was typed while the command shut down", async () => {
  const run = start("report", ["!", `trap 'sleep 0.4; exit 0' INT; touch up; ${gate}`]);
  await shown(run, "");
  while (!(await Bun.file(`${project.folder}/up`).exists())) await Bun.sleep(20);
  run.type("\x03");
  await Bun.sleep(100);
  run.type("\r");
  expect(await finished(run, 130)).toContain("· stopped");
});

test("a program that takes ctrl+c itself and ends much later was not stopped", async () => {
  const run = start("report", ["!", `trap : INT; touch up; ${gate}; echo went`]);
  while (!(await Bun.file(`${project.folder}/up`).exists())) await Bun.sleep(20);
  run.type("\x03");
  await Bun.sleep(2300);
  await release();
  expect(await finished(run)).toContain("· exit 0");
});

test("a signal to / leaves no mode of the program on", async () => {
  const run = start("report", ["!", `printf '\\033[?1049h\\033[?1000h'; ${lingering("pids")}`]);
  await started("pids");
  run.child.kill("SIGTERM");
  await run.child.exited;
  expect(run.raw()).toContain("\x1b[?1049l");
  expect(run.raw()).toContain("\x1b[?1000l");
});

test("the line of your command stands before what the agent does next", async () => {
  const run = start("command", ["!", "echo mine"]);
  const screen = await finished(run);
  expect(screen.indexOf("● You ran echo mine")).toBeLessThan(screen.indexOf("● Ran printf"));
});

test("the prompt says that a line will run in your shell", async () => {
  const run = await chat();
  run.type("!ls");
  await run.shows("enter run in your shell");
  run.type("\x15");
  run.type("plain");
  await run.shows("plain");
  expect(run.display()).not.toContain("enter run in your shell");
  run.child.kill("SIGKILL");
});

test("a pattern that found nothing says that patterns need quotes", async () => {
  const failed = await project.run("report", ["!", "ls", "*.nothing"]);
  expect(failed.stderr).toContain("Patterns need quotes: / ! 'ls *.nothing'");
  const quoted = await project.run("report", ["!", "ls *.nothing"]);
  expect(quoted.stderr).not.toContain("Patterns need quotes");
  const found = await project.run("report", ["!", "echo", "*.nothing"]);
  expect(found.stderr).not.toContain("Patterns need quotes");
});

test("a chat does not take a command of several lines from its arguments", async () => {
  const { exitCode, stderr } = await project.run("report", ["-i", "!", "echo a\necho b"]);
  expect(exitCode).toBe(1);
  expect(stderr).toContain("A ! command in a chat is one line");
  expect((await heard())[0]).toBe("what");
});
