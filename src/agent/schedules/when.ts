import { twoDigits } from "~/support/two-digits.ts";

export type When = { kind: "repeating"; expression: string } | { kind: "once"; at: string };

const LOCAL_TIME = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d))?$/;
const DATE_LIKE = /^\d{4}-\d\d/;
const FIVE_FIELDS = "Give a cron expression with five fields, or one local time such as 2026-01-31T09:00";
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const instantOf = (local: string) => new Date(local).getTime();

export function nextAfter(when: When, now: number) {
  switch (when.kind) {
    case "once": {
      const at = instantOf(when.at);
      return at > now ? at : undefined;
    }
    case "repeating":
      return Bun.cron.parse(when.expression, now)?.getTime();
    default:
      return when satisfies never;
  }
}

export function readWhen(text: string, now: number): { when: When; next: number } {
  const trimmed = text.trim();
  return DATE_LIKE.test(trimmed) ? readOnce(trimmed, now) : readRepeating(trimmed, now);
}

function readOnce(text: string, now: number) {
  const parts = LOCAL_TIME.exec(text);
  if (!parts) throw new Error(`Give a single time as a local time without a zone, such as 2026-01-31T09:00`);
  const [year = 0, month = 0, day = 0, hours = 0, minutes = 0, seconds = 0] = parts
    .slice(1)
    .map((part) => Number(part ?? 0));
  const date = new Date(year, month - 1, day, hours, minutes, seconds);
  if (date.getMonth() !== month - 1 || date.getDate() !== day || hours > 23 || minutes > 59) {
    throw new Error(`There is no such time: ${text}`);
  }
  const at = date.getTime();
  if (at <= now) throw new Error(`${text} is in the past. It is now ${localTime(now)}`);
  return { when: { kind: "once", at: `${localTime(at)}:${twoDigits(date.getSeconds())}` } as const, next: at };
}

function readRepeating(expression: string, now: number) {
  const fields = expression.split(/\s+/);
  if (fields.length === 6) throw new Error(`The shortest interval is one minute. ${FIVE_FIELDS}`);
  if (fields.length !== 5) throw new Error(FIVE_FIELDS);
  const when = { kind: "repeating", expression: fields.join(" ") } as const;
  const next = nextAfter(when, now);
  if (next === undefined) throw new Error(`${expression} never matches a date`);
  return { when, next };
}

const timeOfDay = (date: Date) => `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
const dayOf = (date: Date) => `${MONTHS[date.getMonth()]} ${date.getDate()}`;

export function localTime(at: number) {
  const date = new Date(at);
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}T${timeOfDay(date)}`;
}

function daysFrom(now: number, at: number) {
  const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  return Math.round((midnight(at) - midnight(now)) / 86_400_000);
}

export function clockTime(at: number, now: number) {
  const date = new Date(at);
  return daysFrom(now, at) === 0 ? timeOfDay(date) : `${dayOf(date)} ${timeOfDay(date)}`;
}

export function timeInWords(at: number, now: number) {
  const date = new Date(at);
  const days = daysFrom(now, at);
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : `on ${dayOf(date)}`;
  return `${day} at ${timeOfDay(date)}`;
}

export function describeWhen(when: When, now: number) {
  switch (when.kind) {
    case "once":
      return `once ${timeInWords(instantOf(when.at), now)}`;
    case "repeating":
      return describeExpression(when.expression) ?? `cron ${when.expression}`;
  }
}

const isNumber = (field: string) => /^\d+$/.test(field);
const stepOf = (field: string) => /^\*\/(\d+)$/.exec(field)?.[1];
const every = (step: string, unit: string) => (step === "1" ? `every ${unit}` : `every ${step} ${unit}s`);

function describeExpression(expression: string) {
  const [minute = "", hour = "", day = "", month = "", weekday = ""] = expression.split(" ");
  const isDaily = day === "*" && month === "*";
  if (isDaily && weekday === "*" && hour === "*") {
    if (minute === "*") return "every minute";
    const step = stepOf(minute);
    if (step) return every(step, "minute");
    if (isNumber(minute)) return `every hour at :${twoDigits(Number(minute))}`;
  }
  const hours = stepOf(hour);
  if (isDaily && weekday === "*" && isNumber(minute) && hours) {
    return `${every(hours, "hour")} at :${twoDigits(Number(minute))}`;
  }
  if (!isNumber(minute) || !isNumber(hour) || month !== "*") return undefined;
  const at = `at ${twoDigits(Number(hour))}:${twoDigits(Number(minute))}`;
  if (isNumber(day) && weekday === "*") return `on day ${day} of every month ${at}`;
  if (day !== "*") return undefined;
  if (weekday === "*") return `every day ${at}`;
  if (weekday === "1-5") return `every weekday ${at}`;
  const named = isNumber(weekday) ? DAYS[Number(weekday)] : undefined;
  return named && `every ${named} ${at}`;
}
