import { expect, test } from "bun:test";
import type { SubmissionId, TaskId } from "@earendil-works/pi-durable";
import { delayToNext, settleRun, takeDue } from "~/agent/schedules/due.ts";
import { clockTime, describeWhen, readWhen, timeInWords } from "~/agent/schedules/when.ts";
import type { Schedule, Schedules } from "~/agent/schedules/store.ts";

const at = (day: number, hours: number, minutes = 0) => new Date(2026, 5, day, hours, minutes).getTime();
const now = at(10, 8, 30);

function schedule(expression: string, next: number, id = "a"): Schedule {
  const when = { kind: "repeating", expression } as const;
  const state = { kind: "active", next } as const;
  return { id, call: 1 as TaskId, title: id, prompt: id, when, state, failures: 0 };
}

const doc = (...schedules: Schedule[]): Schedules => ({ isTicking: true, schedules, runs: [] });
const nextOf = ({ state }: Schedule) => (state.kind === "active" ? state.next : undefined);
const titles = (fired: { schedule: Schedule }[]) => fired.map((one) => one.schedule.title);

test("five fields repeat and an ISO local time happens once", () => {
  expect(readWhen("0 9 * * *", now)).toEqual({
    when: { kind: "repeating", expression: "0 9 * * *" },
    next: at(10, 9),
  });
  expect(readWhen("2026-06-11T09:00", now)).toEqual({
    when: { kind: "once", at: "2026-06-11T09:00:00" },
    next: at(11, 9),
  });
});

test.each([
  ["* * * * * *", /shortest interval is one minute/],
  ["*/30 * * * * *", /shortest interval is one minute/],
  ["every day", /five fields/],
  ["61 * * * *", /Invalid cron expression/],
  ["0 0 30 2 *", /never matches/],
  ["2026-06-10T08:00", /in the past. It is now 2026-06-10T08:30/],
  ["2026-02-30T09:00", /no such time/],
  ["2026-13-01T09:00", /no such time/],
  ["2026-06-11T09:00Z", /local time/],
])("%s is refused", (text, message) => {
  expect(() => readWhen(text, now)).toThrow(message);
});

test.each([
  ["* * * * *", "every minute"],
  ["*/5 * * * *", "every 5 minutes"],
  ["*/1 * * * *", "every minute"],
  ["0 */1 * * *", "every hour at :00"],
  ["15 * * * *", "every hour at :15"],
  ["0 */2 * * *", "every 2 hours at :00"],
  ["0 9 * * *", "every day at 09:00"],
  ["30 18 * * 1-5", "every weekday at 18:30"],
  ["0 9 * * 1", "every Monday at 09:00"],
  ["0 9 1 * *", "on day 1 of every month at 09:00"],
  ["0 9-17 * * *", "cron 0 9-17 * * *"],
])("%s is said as %s", (expression, words) => {
  expect(describeWhen({ kind: "repeating", expression }, now)).toBe(words);
});

test("a time is said by its day", () => {
  expect(timeInWords(at(10, 9), now)).toBe("today at 09:00");
  expect(timeInWords(at(11, 9), now)).toBe("tomorrow at 09:00");
  expect(timeInWords(at(20, 9), now)).toBe("on Jun 20 at 09:00");
  expect(clockTime(at(10, 9), now)).toBe("09:00");
  expect(clockTime(at(20, 9), now)).toBe("Jun 20 09:00");
});

test("times that passed while nothing ran fire once, and the next one is in the future", () => {
  const work = doc(schedule("*/5 * * * *", at(1, 0)));
  expect(titles(takeDue(work, now))).toEqual(["a"]);
  expect(nextOf(work.schedules[0]!)).toBe(at(10, 8, 35));
  expect(takeDue(work, now)).toEqual([]);
});

test("a fired schedule says the time it was due", () => {
  const [fired] = takeDue(doc(schedule("0 8 * * *", at(10, 8))), now);
  expect(fired?.due).toBe(at(10, 8));
});

test("a schedule whose last run still works skips this time", () => {
  const work = doc(schedule("*/5 * * * *", now));
  work.runs.push({ schedule: "a", title: "a", due: now, submission: 7 as SubmissionId });
  expect(takeDue(work, now)).toEqual([]);
  expect(nextOf(work.schedules[0]!)).toBe(at(10, 8, 35));
});

test("a single time fires once and is gone when its message was answered", () => {
  const once: Schedule = { ...schedule("", now), when: { kind: "once", at: "2026-06-10T08:30:00" } };
  const work = doc(once);
  expect(titles(takeDue(work, now))).toEqual(["a"]);
  expect(takeDue(work, at(20, 9))).toEqual([]);
  work.runs.push({ schedule: "a", title: "a", due: now, submission: 7 as SubmissionId });
  settleRun(work, 7 as SubmissionId, "answered");
  expect(work.schedules).toEqual([]);
});

test("a clock set back brings the next time closer and fires nothing early", () => {
  const work = doc(schedule("*/5 * * * *", at(10, 12)));
  expect(takeDue(work, now)).toEqual([]);
  expect(nextOf(work.schedules[0]!)).toBe(at(10, 8, 35));
});

test("a time saved under another clock is taken again from the expression", () => {
  const work = doc(schedule("0 14 * * *", at(10, 9)));
  expect(takeDue(work, now)).toEqual([]);
  expect(nextOf(work.schedules[0]!)).toBe(at(10, 14));
});

test("a clock set forward fires once", () => {
  const work = doc(schedule("*/5 * * * *", at(10, 8, 35)));
  expect(titles(takeDue(work, at(12, 9)))).toEqual(["a"]);
  expect(takeDue(work, at(12, 9))).toEqual([]);
});

test("five failures in a row pause a schedule, and a success starts the count again", () => {
  const work = doc(schedule("*/5 * * * *", now));
  const settle = (outcome: "answered" | "failed" | "aborted") => {
    work.runs.push({ schedule: "a", title: "a", due: now, submission: 7 as SubmissionId });
    return settleRun(work, 7 as SubmissionId, outcome);
  };
  for (let run = 0; run < 4; run++) expect(settle("failed")).toEqual(["● a · failed"]);
  settle("answered");
  for (let run = 0; run < 4; run++) settle("failed");
  settle("aborted");
  expect(work.schedules[0]?.state.kind).toBe("active");
  expect(settle("failed")).toEqual(["● a · failed", "● a · paused after 5 failures"]);
  expect(work.schedules[0]?.state.kind).toBe("failedOut");
  expect(takeDue(work, at(20, 9))).toEqual([]);
});

test("one timer waits for the next time, and looks again after a minute at the latest", () => {
  expect(delayToNext(doc(), now)).toBeUndefined();
  expect(delayToNext(doc(schedule("*", now + 5000), schedule("*", now + 900, "b")), now)).toBe(900);
  expect(delayToNext(doc(schedule("*", at(20, 9))), now)).toBe(60_000);
  expect(delayToNext(doc(schedule("*", at(1, 9))), now)).toBe(0);
});

test("several alarms in one message are counted each", () => {
  const work = doc(schedule("*/5 * * * *", now), schedule("*/5 * * * *", now, "b"));
  const settle = (outcome: "answered" | "failed") => {
    for (const id of ["a", "b"]) work.runs.push({ schedule: id, title: id, due: now, submission: 7 as SubmissionId });
    return settleRun(work, 7 as SubmissionId, outcome);
  };
  expect(settle("failed")).toEqual(["● a · failed", "● b · failed"]);
  expect(work.schedules.map((one) => one.failures)).toEqual([1, 1]);
  settle("answered");
  expect(work.schedules.map((one) => one.failures)).toEqual([0, 0]);
});
