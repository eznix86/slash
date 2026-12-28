import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  askingTaskAlert,
  endedTaskAlert,
  foregroundAlert,
  scheduleAlert,
  waitingTaskAlert,
} from "~/commands/host/alerts.ts";
import { sessionNameFile } from "~/sessions/session-name.ts";

const task = { session: "/nowhere/website/1", folder: "/work/website", title: "yep do it" };
const global = { session: "/nowhere/_global/1", folder: "/work/website", title: "what is a monad" };

test("each notification of a task is its title, then what happened and the folder", () => {
  expect([
    askingTaskAlert(task),
    endedTaskAlert(task, "finished"),
    endedTaskAlert(task, "failed"),
    waitingTaskAlert(task),
    foregroundAlert("finished", task),
  ]).toEqual([
    { title: "yep do it", line: "Waits for you · website" },
    { title: "yep do it", line: "Finished · website" },
    { title: "yep do it", line: "Failed · website" },
    { title: "yep do it", line: "Waits for its next schedule · website" },
    { title: "yep do it", line: "Finished · website" },
  ]);
  expect(endedTaskAlert(task, "finished", "12 tests pass").line).toBe("Finished · 12 tests pass");
  expect(scheduleAlert({ title: "check the nodes", failed: false, isLast: false }, task)).toEqual({
    title: "check the nodes",
    line: "Scheduled run finished · website",
  });
});

test("the global conversation is named as the place, not the folder", () => {
  expect(endedTaskAlert(global, "finished").line).toBe("Finished · global");
});

test("a notification goes by the name of the session, cleaned", async () => {
  const session = await mkdtemp(join(tmpdir(), "pi-alert-"));
  await sessionNameFile(session).save("Compare \x1b[31mthe login\x07 options");
  expect(askingTaskAlert({ ...task, session }).title).toBe("Compare the login options");
  await rm(session, { recursive: true });
});
