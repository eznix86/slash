import { askingTaskAlert, waitingTaskAlert } from "~/commands/host/alerts.ts";
import type { Alert } from "~/support/alert.ts";

export type TaskAlertsOptions = { alert: (alert: Alert) => Promise<void>; titleOf: (id: number) => string };

export function taskAlerts({ alert, titleOf }: TaskAlertsOptions) {
  let isWatched = false;
  let hasSaidWaiting = false;
  let asked: number[] = [];
  const saidAsking = new Set<number>();

  return {
    rest(watched: boolean) {
      isWatched = watched;
    },
    wasWatched: () => isWatched,
    asks(questions: number[]) {
      asked = questions;
    },
    isAsking: () => asked.length > 0,
    sayAsking(id: number) {
      const unsaid = asked.filter((question) => !saidAsking.has(question));
      for (const question of unsaid) saidAsking.add(question);
      if (unsaid.length > 0) void alert(askingTaskAlert(id, titleOf(id)));
    },
    sayWaiting(id: number) {
      if (hasSaidWaiting) return;
      hasSaidWaiting = true;
      if (!isWatched) void alert(waitingTaskAlert(id, titleOf(id)));
    },
    skipWaiting() {
      hasSaidWaiting = true;
    },
  };
}
