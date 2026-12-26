import { counted } from "~/support/counted.ts";

export type ScheduleInfo = { id: string; title: string; prompt: string; when: string; next: number };

export type ScheduleStatus = { isTicking: boolean; active: ScheduleInfo[] };

export const ticking = ({ isTicking, active }: ScheduleStatus) => (isTicking ? active : []);

export function countSchedules(count: number) {
  return counted(count, "schedule");
}
