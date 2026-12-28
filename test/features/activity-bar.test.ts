import { expect, setDefaultTimeout, test } from "bun:test";
import { isAlive } from "~test/support/background.ts";
import { command, DOWN, ESC, gated, subagent, useBar } from "~test/support/bar.ts";
import { gone, pidsIn } from "~test/support/jobs.ts";

setDefaultTimeout(40_000);
const { project, open, start } = useBar();

const OPENS = "enter opens · x twice stops · esc back";
const LIVE = "live · ctrl+o details · x twice stops · esc back";
const LIVE_LINE = LIVE.replace("+", "\\+");
const ANSWERED = "% CPU";
const BAR = "1 agent · 1 command";

const both = [{ calls: [command(gated()), subagent("wait find the login code")] }, { text: "Both started." }];

test("the bar counts the work, the list groups it, and a subagent and a command can be opened", async () => {
  const run = start(["-i", "go"], both);
  await run.shown(new RegExp(`Both started[\\s\\S]*${ANSWERED}[\\s\\S]*Ask anything[\\s\\S]*${BAR} +↓ open`));
  run.type(DOWN);
  const list = await run.shown(/1 step[\s\S]*enter opens/);
  expect(list).toMatch(
    /Agents\n› worker {2}wait find the login code {2,}1 step · (Ran|Running) echo found-it\n {2}Commands\n {2}echo \$\$.* \d+s\n/,
  );

  run.type("\r");
  const agent = await run.shown(new RegExp(`Ran echo found-it[\\s\\S]*${LIVE_LINE}`));
  expect(agent).toMatch(/^worker · wait find the login code · small · 1 step · \d+s\n/);
  expect(agent).toContain("› wait find the login code");
  expect(agent).not.toContain("Thinking about");
  run.type("\x0f");
  await run.shown("Thinking about wait find the login code.");
  run.type("\x0f");
  await run.shown(/^(?![\s\S]*Thinking about)[\s\S]*Ran echo found-it/);

  await open("child-go");
  const over = await run.shown(/Report on wait find the login code[\s\S]*ended · esc back/);
  expect(over).not.toContain(LIVE);
  run.type(ESC);
  await run.shown(/Commands\n› echo[\s\S]*enter opens/);
  run.type("\r");
  await run.shown(new RegExp(`log-line[\\s\\S]*${LIVE_LINE}`));
  await open("go");
  await run.shown(/went[\s\S]*(ended · esc back|the answer is ready)/);
  run.type(ESC);
  await run.shown(/enter opens|Nothing is running[\s\S]*esc back/);
  run.type(ESC);
  await run.shown(new RegExp(`login code ended[\\s\\S]*ended · exit 0[\\s\\S]*${ANSWERED}[\\s\\S]*Ask anything`));
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("down keeps its old meaning while there is text, and without anything to open", async () => {
  const run = start(["-i", "go"], [{ calls: [command(gated())] }, { text: "Started." }]);
  await run.shown(/1 command +↓ open/);
  run.type("ab");
  await run.shown("› ab");
  run.type(DOWN);
  run.type("cd");
  await run.shown("› abcd");
  expect(run.display()).not.toContain("Commands");
  await open("go");
  await run.shown(/^(?![\s\S]*↓ open)[\s\S]*abcd/);
  run.type("\x7f\x7f\x7f\x7f");
  await run.shown("Ask anything");
  run.type(DOWN);
  run.type("after");
  await run.shown("› after");
  expect(run.display()).not.toContain("esc back");
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("down during a run opens the list, and esc shows what was missed once and in order", async () => {
  const steps = [
    { calls: [command(gated())] },
    { gate: "first", calls: [["bash", { command: "echo step-one" }] as [string, object]] },
    { gate: "second", text: "The last words." },
  ];
  const run = start(["-i", "go"], steps);
  await run.shown(/1 command +↓ open/);
  run.type("/");
  await run.shown("enter send");
  run.type(DOWN);
  run.type("steer me");
  await run.shown("› steer me");
  run.type(ESC);
  await run.shown(/^(?![\s\S]*enter send)[\s\S]*↓ open/);

  run.type(DOWN);
  await run.shown(OPENS);
  run.type("never sent\r");
  await run.shown(LIVE);
  run.type("also never sent");
  await open("first");
  await open("second");
  await run.shown(/the answer is ready\n+[^\n]*esc back/);
  expect(run.display()).not.toContain("The last words.");
  run.type(ESC);
  await run.shown(/Commands\n› echo/);
  run.type(ESC);
  const main = await run.shown(/The last words\.[\s\S]*Ask anything/);
  expect(main.match(/Ran echo step-one/g)).toHaveLength(1);
  expect(main.match(/The last words\./g)).toHaveLength(1);
  expect(main.indexOf("Ran echo step-one")).toBeLessThan(main.indexOf("The last words."));
  expect(main).not.toContain("never sent");
  run.type("\x04");
  await run.shown("Ctrl+D again stops 1 command");
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("a question of the run is said in a view, and is asked after esc", async () => {
  const question = {
    question: "Which database?",
    choices: [
      { label: "Postgres", explanation: "there" },
      { label: "SQLite", explanation: "small" },
    ],
  };
  const steps = [
    { calls: [command(gated())] },
    { gate: "ask", calls: [["ask_user", question] as [string, object]] },
    { text: "Chosen." },
  ];
  const run = start(["-i", "go"], steps);
  await run.shown(/1 command +↓ open/);
  run.type(DOWN);
  await run.shown(OPENS);
  await open("ask");
  await run.shown(/1 question for you\n+[^\n]*esc back/);
  run.type("\r");
  await run.shown(/log-line[\s\S]*1 question for you\n+live/);
  run.type(ESC);
  await run.shown(/Commands\n› echo/);
  run.type(ESC);
  await run.shown("↑↓ select · enter choose · esc no answer");
  run.type("\r");
  await run.shown("Chosen.");
  await open("go");
});

test("ctrl+c in a view goes back first, and stops the run on the next press", async () => {
  const run = start(["-i", "go"], [{ calls: [command(gated())] }, { gate: "never", text: "No." }]);
  await run.shown(/1 command +↓ open/);
  run.type(DOWN);
  await run.shown(OPENS);
  run.type("\x03");
  await run.shown(/^(?![\s\S]*enter opens)[\s\S]*↓ open/);
  expect(run.child.exitCode).toBeNull();
  expect(pidsIn(project()).every(isAlive)).toBe(true);
  run.type("\x03");
  await run.shown("Ask anything");
  expect(run.display()).not.toContain("No.");
  expect(pidsIn(project()).every(isAlive)).toBe(true);
  run.type("\x03");
  expect(await run.child.exited).toBe(0);
  await gone(pidsIn(project()));
});

test("x twice stops a command, and a subagent in the background", async () => {
  const run = start(["-i", "go"], both);
  await run.shown(new RegExp(`${ANSWERED}[\\s\\S]*${BAR}`));
  run.type(DOWN);
  await run.shown(/› worker[\s\S]*enter opens/);
  run.type("x");
  await run.shown("press x again to stop");
  await Bun.sleep(200);
  run.type("x");
  await run.shown(/Commands\n› echo/);
  expect(run.display()).not.toContain("Agents\n");
  run.type("\r");
  await run.shown(new RegExp(`log-line[\\s\\S]*${LIVE_LINE}`));
  run.type("x");
  await run.shown("press x again to stop");
  await Bun.sleep(200);
  run.type("x");
  await run.shown("ended · esc back");
  await gone(pidsIn(project()));
});

test("x twice in its view stops a subagent that the run waits for", async () => {
  const steps = [{ calls: [subagent("wait for the callers", false)] }, { text: "Went on without it." }];
  const run = start(["go"], steps);
  await run.shown(/1 agent +↓ open/);
  run.type(DOWN);
  await run.shown(/› worker[\s\S]*enter opens/);
  run.type("\r");
  await run.shown(new RegExp(`Ran echo found-it[\\s\\S]*${LIVE_LINE}`));
  run.type("x");
  await run.shown("press x again to stop");
  await Bun.sleep(200);
  run.type("x");
  await run.shown(/(ended · esc back|the answer is ready)/);
  run.type(ESC);
  await run.shown("Nothing is running");
  run.type(ESC);
  await run.shown("Went on without it.");
  expect(await run.child.exited).toBe(0);
});

test("a single run that ends while a view is open waits for esc", async () => {
  const steps = [{ calls: [command(gated())] }, { gate: "answer", text: "All done." }];
  const run = start(["go"], steps);
  await run.shown(/1 command +↓ open/);
  run.type(DOWN);
  await run.shown(OPENS);
  run.type("\r");
  await run.shown(LIVE);
  await open("answer");
  await open("go");
  await run.shown(/the answer is ready\n+[^\n]*esc back/);
  expect(run.child.exitCode).toBeNull();
  run.type(ESC);
  await run.shown("Nothing is running");
  run.type(ESC);
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("All done.");
});

test("an opened task shows its own subagents and commands, and they can be opened", async () => {
  const run = start(["-b", "go"], both, { JOB_CONTROL: "on" });
  expect(await run.child.exited).toBe(0);
  const list = start(["tasks"], both, { JOB_CONTROL: "on" });
  await list.shown("enter open");
  list.type("\r");
  await list.shown(new RegExp(`${ANSWERED}[\\s\\S]*${BAR} +↓ open`));
  list.type(DOWN);
  const opened = await list.shown(/› worker[\s\S]*echo[\s\S]*enter opens/);
  expect(opened).not.toContain("#1 go");
  expect(opened).not.toContain("Tasks\n");
  list.type("\r");
  await list.shown(new RegExp(`Ran echo found-it[\\s\\S]*${LIVE_LINE}`));
  await open("child-go");
  await list.shown(/Report on wait find the login code[\s\S]*(ended · esc back|the answer is ready)/);
  list.type(ESC);
  await list.shown(/› echo[\s\S]*enter opens/);
  list.type("\r");
  await list.shown(new RegExp(`log-line[\\s\\S]*${LIVE_LINE}`));
  await open("go");
  await list.shown(/went[\s\S]*(ended · esc back|the answer is ready)/);
});

test("a task in the list says that it waits for you, /tasks opens the list at it, and it opens from there", async () => {
  const question = {
    question: "Which database?",
    choices: [
      { label: "Postgres", explanation: "there" },
      { label: "SQLite", explanation: "small" },
    ],
  };
  const asks = [{ calls: [["ask_user", question] as [string, object]] }, { text: "Chosen." }];
  const background = start(["-b", "update the README"], asks, { JOB_CONTROL: "on" });
  expect(await background.child.exited).toBe(0);

  const run = start(["-i"], asks, { JOB_CONTROL: "on" });
  await run.shown(/1 task · 1 waits for you +↓ open/);
  run.type("/tasks\r");
  await run.shown(/Sessions\n[\s\S]*› 1  update the README {2,}waiting for you[\s\S]*enter open · x stop · esc close/);
  run.type("\r");
  await run.shown("enter choose");
  expect(run.display()).toContain("Which database?");
  run.type("\r");
  await run.shown("Chosen.");
  run.type("\x1b");
});

test("x twice stops a task from the list", async () => {
  const steps = [{ gate: "never", text: "No." }];
  const background = start(["-b", "sleep on it"], steps, { JOB_CONTROL: "on" });
  expect(await background.child.exited).toBe(0);
  const run = start(["-i"], steps, { JOB_CONTROL: "on" });
  await run.shown(/1 task +↓ open/);
  run.type(DOWN);
  await run.shown("#1 sleep on it");
  run.type("x");
  await run.shown("press x again to stop");
  await Bun.sleep(200);
  run.type("x");
  await run.shown(/#1 sleep on it {2,}stopped/);
  run.type(ESC);
  await run.shown(/^(?![\s\S]*↓ open)[\s\S]*Ask anything/);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

const waits = (name: string) =>
  command(`: ${name}; echo $$ >> pids; while [ ! -f ${name} ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done`);

test("the chosen row stays chosen when a row above it goes", async () => {
  const steps = [{ calls: [waits("alpha"), waits("beta"), waits("gamma")] }, { text: "Started." }];
  const run = start(["-i", "go"], steps);
  await run.shown(new RegExp(`${ANSWERED}[\\s\\S]*Ask anything[\\s\\S]*3 commands +↓ open`));
  run.type(DOWN);
  const [first, second, third] = [...(await run.shown(OPENS)).matchAll(/ : (\w+);/g)].map((match) => match[1]!);
  run.type(DOWN);
  await run.shown(`› : ${second};`);
  await open(first!);
  const after = await run.shown(new RegExp(`^(?![\\s\\S]*: ${first};)[\\s\\S]*enter opens`));
  expect(after).toContain(`› : ${second};`);
  expect(after).toContain(`  : ${third};`);
  await open(second!);
  await open(third!);
});

test("down moves in an open question and does not open the list", async () => {
  const question = {
    question: "Which database?",
    choices: [
      { label: "Postgres", explanation: "there" },
      { label: "SQLite", explanation: "small" },
    ],
  };
  const steps = [
    { calls: [command(gated())] },
    { calls: [["ask_user", question] as [string, object]] },
    { text: "Ok." },
  ];
  const run = start(["-i", "go"], steps);
  await run.shown(/› +1?\.? ?Postgres[\s\S]*esc no answer/);
  run.type(DOWN);
  await run.shown(/› +2?\.? ?SQLite/);
  expect(run.display()).not.toContain("enter opens");
  run.type("\r");
  await run.shown("Ok.");
  await open("go");
});

test("a subagent that waits for a free place is counted and listed", async () => {
  const calls = [1, 2, 3, 4].map((number) => subagent(`wait number ${number}`));
  const run = start(["-i", "go"], [{ calls }, { text: "Started." }]);
  await run.shown(/Ask anything[\s\S]*4 agents +↓ open/);
  run.type(DOWN);
  await run.shown(/^(?:(?!free place)[\s\S])*free place(?:(?!free place)[\s\S])*enter opens/);
  await open("child-go");
});

test("enter on a task during a run says when it opens, and asks no leave question", async () => {
  const steps = [{ calls: [command(gated())] }, { gate: "never", text: "No." }];
  const background = start(["-b", "sleep on it"], [{ gate: "never", text: "No." }], { JOB_CONTROL: "on" });
  expect(await background.child.exited).toBe(0);
  const run = start(["-i", "go"], steps);
  await run.shown(/1 command · 1 task +↓ open/);
  run.type(DOWN);
  await run.shown(/› echo[\s\S]*#1 sleep on it/);
  run.type(DOWN);
  await run.shown("› #1 sleep on it");
  run.type("\r");
  const said = await run.shown("A task opens at › after this run");
  expect(said).not.toContain("Enter again");
});

const counting = command(
  "echo $$ >> pids; printf 'line-%s\\n' $(seq 200); while [ ! -f more ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done; " +
    "printf 'late-%s\\n' $(seq 12); while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done",
);

test("a view scrolls, and new output does not move a page that is scrolled up", async () => {
  const run = start(["-i", "go"], [{ calls: [counting] }, { gate: "answer", text: "All done." }]);
  await run.shown(/1 command +↓ open/);
  run.type(DOWN);
  await run.shown(OPENS);
  run.type("\r");
  await run.shown(/line-200\n/);
  run.type("\x1b[5~");
  const up = await run.shown(/^(?![\s\S]*line-200\n)[\s\S]*line-1\d\d\n/);
  run.type("\x1b[A");
  const higher = await run.shown((screen) => screen !== up);
  await open("more");
  const after = await run.shown("↓ 12 new lines");
  expect(after.split("\n").slice(2, 30)).toEqual(higher.split("\n").slice(2, 30));
  run.type("g");
  await run.shown(/\n│ line-13\n/);
  run.type("G");
  await run.shown(/late-12\n[\s\S]*live · /);
  run.type("\x1b[5~");
  run.type("\x1b[6~");
  await run.shown(/late-12\n[\s\S]*live · /);
  await open("answer");
  await run.shown(/the answer is ready\n+live · ctrl\+o details · x twice stops · esc back/);
  await open("go");
});
