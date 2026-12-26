import type { Agent } from "~/commands/work/snapshot.ts";
import { followTranscript } from "~/agent/transcript/follow.ts";
import type { App } from "~/app.ts";
import { inMinutes } from "~/commands/tasks/task-rows.ts";
import type { Work } from "~/commands/work/work.ts";
import { elapsed } from "~/console/measurements.ts";
import { clean } from "~/console/rendering/clean.ts";
import type { LiveSource } from "~/console/work/live-page.ts";
import { counted } from "~/support/counted.ts";

const REFRESH_MS = 250;

function lastSeen<T>(read: () => T | undefined) {
  let seen = read();
  let endedAt: number | undefined;
  return () => {
    const now = read();
    seen = now ?? seen;
    endedAt = now ? undefined : (endedAt ?? Date.now());
    return { seen, endedAt };
  };
}

export function agentView(app: App, work: Work, id: number): LiveSource {
  const { conversation } = work;
  const agent = lastSeen<Agent>(() => work.snapshot().agents.find((one) => one.id === id));

  return {
    title() {
      const { seen, endedAt } = agent();
      if (!seen) return "";
      const { kind, title, model, startedAt } = seen;
      const taken = seen.steps === undefined ? [] : [counted(seen.steps, "step")];
      return clean([kind, title, model, ...taken, elapsed(startedAt, endedAt)].join(" · "));
    },
    isEnded: () => agent().endedAt !== undefined,
    stop: () => void conversation.stopSubagent(id).catch(() => {}),
    show(controls) {
      const view = app.terminal.pages.run(controls);
      const closed = Promise.withResolvers<void>();
      const watched = { watch: () => conversation.watch(id), compactionSize: conversation.compactionSize };
      const following = { conversation: watched, terminal: view.surface, replay: { kind: "all" } as const };
      void followTranscript(following, () => closed.promise)
        .catch(() => {})
        .finally(view.close);
      const ticking = setInterval(controls.repaint, REFRESH_MS);
      return {
        body: view.rows,
        activity: view.activityLine,
        close() {
          clearInterval(ticking);
          closed.resolve();
          view.close();
        },
      };
    },
  };
}

export function commandView(app: App, work: Work, job: number): LiveSource {
  const { conversation } = work;
  const command = lastSeen(() => work.snapshot().commands.find((one) => one.id === job));

  return {
    title() {
      const { seen, endedAt } = command();
      if (!seen) return "";
      const ran = endedAt === undefined ? inMinutes(seen.startedAt) : elapsed(seen.startedAt, endedAt);
      return `${clean(seen.title)} · ${ran}`;
    },
    isEnded: () => command().endedAt !== undefined,
    stop: () => void conversation.stopJobs("user", job).catch(() => {}),
    show(controls) {
      let output = "";
      let isClosed = false;
      let next: Timer | undefined;
      async function follow() {
        output = await conversation.jobOutput(job).catch(() => output);
        if (isClosed) return;
        controls.repaint();
        next = setTimeout(follow, REFRESH_MS);
      }
      void follow();
      const shown = app.terminal.pages.log({ command: command().seen?.command ?? "", output: () => output }, controls);
      return {
        ...shown,
        close() {
          isClosed = true;
          clearTimeout(next);
        },
      };
    },
  };
}
