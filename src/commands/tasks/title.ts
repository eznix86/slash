import { cut } from "~/console/rendering/cut.ts";
import { sessionName } from "~/sessions/session-name.ts";
import type { TaskRecord } from "~/tasks/record.ts";

export type Titled = Pick<TaskRecord, "session" | "title">;

export type ShownTitle = { title: string; message?: string };

const LONGEST_MESSAGE = 24;

export const inWords = ({ title, message }: ShownTitle) =>
  message === undefined ? title : `${title} · ${cut(message, LONGEST_MESSAGE)}`;

export const taskTitle = ({ session, title }: Titled) => sessionName(session) ?? title;

export function shownTitles(records: readonly Titled[]): ShownTitle[] {
  const titles = records.map(taskTitle);
  const counts = new Map<string, number>();
  for (const title of titles) counts.set(title, (counts.get(title) ?? 0) + 1);
  return records.map((record, at) => {
    const title = titles[at]!;
    const isShared = counts.get(title)! > 1 && title !== record.title;
    return isShared ? { title, message: record.title } : { title };
  });
}
