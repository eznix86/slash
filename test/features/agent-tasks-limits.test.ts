import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { doing, startOf, task, type Call, useAgentTasks } from "~test/support/agent-tasks.ts";
import { until } from "~test/support/background.ts";
import { hostsOver, release, shown, store } from "~test/support/open-task.ts";
import { DAY, passTime } from "~test/support/schedules.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const { project, records, ended, answerOf, ran } = useAgentTasks();

test("stop ends a task that this conversation started and refuses every other one", async () => {
  await ran(["-b", "wait, of the user"]);
  await ran([doing(startOf("wait, of the agent"))]);

  const foreign = await ran(["--new", doing(task("stop", { id: 1 }), task("stop", { id: 2 }))]);

  expect(foreign.stdout.match(/was not started by this conversation, so you cannot stop it/g)).toHaveLength(2);
  expect(records().map((record) => record.end)).toEqual([undefined, undefined]);

  await ran([doing(startOf("wait, a third"))]);
  const own = await ran([doing(task("stop", { id: 3 }))]);

  expect(own.stdout).toContain("Task 3: stopped");
  expect(store(project()).read(3)?.end).toMatchObject({ kind: "stopped" });
});

test("one conversation has at most five tasks running", async () => {
  const starts = [1, 2, 3, 4, 5, 6].map((number) => startOf(`wait ${number}`));

  const { stdout } = await ran([doing(...starts)]);

  expect(stdout).toContain("5 tasks that this conversation started still run");
  expect(records()).toHaveLength(5);
});

test("a task that an agent started cannot start one, and a subagent has no task tool", async () => {
  const nested = doing(startOf("a grandchild"));
  const look: Call = ["agent", { kind: "worker", title: "tools", task: "what have you got" }];

  const single = await ran([doing(startOf(nested), look)]);
  await ended(1);

  expect(answerOf(1)).toContain("An agent started this task, so it cannot start tasks");
  expect(records()).toHaveLength(1);
  expect(single.stdout).toMatch(/offered read write edit bash available_models web_search web_read$/m);
});

test("a run of a schedule cannot start a task", async () => {
  const env = { CLOCK_FILE: join(project().folder, "clock"), TZ: "UTC" };
  const prompt = doing(startOf("from a schedule"));
  const create: Call = ["schedule", { action: "create", when: "0 9 * * *", title: "spawn", prompt }];
  await ran(["-b", doing(create)], env);
  await until(async () => ((await ran(["cron"], env)).stdout.includes("09:00") ? true : undefined));

  await passTime(project(), DAY);

  await until(() => (answerOf(1)?.includes("A scheduled run cannot start a task") ? true : undefined));
  expect(records()).toHaveLength(1);
});

test("stopping or leaving the starter does not end its task", async () => {
  await ran(["-b", doing(startOf("wait, started by a task"), ["bash", { command: "sleep 20" }])]);
  await until(() => store(project()).read(2));

  await ran(["tasks", "stop", "1"]);

  expect(store(project()).read(2)?.end).toBeUndefined();
  expect(store(project()).isAlive(2)).toBe(true);
});

test("a chat shows the rows, ctrl+c leaves the task running, and tasks marks it", async () => {
  const chat = startInTerminal(project(), ["-i", doing(startOf("wait in a chat"))]);
  await shown(chat, /Started task 1: wait in a chat[\s\S]*Ask anything/);
  chat.type(`${doing(task("list"), task("read", { id: 1 }))}\r`);
  await shown(chat, /Listed tasks[\s\S]*Read task 1[\s\S]*Ask anything/);
  chat.type(`${doing(task("stop", { id: 9 }))}\r`);
  await shown(chat, /Couldn.t stop task 9 · No task 9[\s\S]*Ask anything/);
  chat.type(`${doing(startOf("wait, then be stopped"))}\r`);
  await shown(chat, /Started task 2: wait, then be stopped[\s\S]*Ask anything/);
  chat.type(`${doing(task("stop", { id: 2 }))}\r`);
  await shown(chat, /Stopped task 2[\s\S]*Ask anything/);
  chat.type("\x03");
  await chat.child.exited;
  expect(store(project()).isAlive(1)).toBe(true);

  const list = startInTerminal(project(), ["tasks"]);
  await shown(list, /1 +wait in a chat +working.* · agent/);
  list.type("\x1b");
  await list.child.exited;
  await release(project());
  await ended(1);
  await hostsOver(project());
});
