import type { ModelChoice } from "~/config/settings.ts";
import type { PlaceKind } from "~/sessions/place.ts";
import { joinHost, type JoinOptions } from "~/tasks/host-link.ts";
import type { Starter } from "~/tasks/record.ts";
import { ENDED_EARLY, startHost } from "~/tasks/start-host.ts";
import type { TaskStore } from "~/tasks/store.ts";

export type NewRun = Pick<JoinOptions, "intro" | "warn"> & {
  folder: string;
  place: PlaceKind;
  model: ModelChoice;
  prompt: string;
  title?: string;
  startedBy?: Starter;
  asJob?: boolean;
};

export async function startTask(store: TaskStore, run: NewRun) {
  const { folder, place, model, prompt, title, startedBy, asJob, intro, warn } = run;
  const connection = await startHost(store.newSocketPath(), folder);
  const joined = await joinHost(
    connection,
    { kind: "start", place, session: { kind: "aside" }, offersWaysOut: false, measures: "process", person: true },
    { intro, warn, lost: () => new Error(ENDED_EARLY) },
  );
  try {
    await joined.open({ model, announce: true, asJob });
    return await joined.background(
      { draft: "", pending: prompt, title, startedBy },
      ({ task }) => `Task ${task} goes on`,
    );
  } finally {
    await joined.leave();
  }
}
