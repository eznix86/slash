import type { App } from "~/app.ts";
import { updatingOf } from "~/commands/updates/update.ts";
import { dailyCheck } from "~/updates/updates.ts";

export function checkInBackground(app: App): AsyncDisposable {
  const aborting = new AbortController();
  async function check() {
    const updating = updatingOf(app);
    if (!updating || !app.terminal.opensScreens) return;
    const mode = await app.settings.updates();
    if (mode === "off") return;
    const notice = await dailyCheck(updating, mode, aborting.signal);
    if (notice && !aborting.signal.aborted) app.terminal.showUpdate(notice);
  }
  const checked = check().catch(() => {});
  return {
    async [Symbol.asyncDispose]() {
      aborting.abort();
      await checked;
    },
  };
}
