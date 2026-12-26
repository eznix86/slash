import type { Current } from "~/agent/machines/current.ts";
import type { Fired } from "~/agent/schedules/due.ts";
import { clockTime, describeWhen } from "~/agent/schedules/when.ts";

const madeOn = ({ schedule }: Fired, current: Current | undefined) =>
  schedule.machine || current ? ` It was scheduled on ${schedule.machine?.name ?? "this computer"}: do it there.` : "";

export function dueNotice(fired: Fired[], now: number, current?: Current) {
  return {
    places: fired.map(({ schedule: { machine } }) => (machine ? { ...machine } : null)),
    lines: fired.map(({ schedule, due }) => `● ${schedule.title} · scheduled ${clockTime(due, now)}`),
    text: fired
      .map((one) => {
        const { schedule } = one;
        const head = `Scheduled "${schedule.title}" is due (${describeWhen(schedule.when, now)}, id ${schedule.id}).`;
        return `${head}${madeOn(one, current)} Do this now:\n${schedule.prompt}`;
      })
      .join("\n\n"),
  };
}

export function failureNotice(lines: string[]) {
  return { lines, text: lines.join("\n") };
}
