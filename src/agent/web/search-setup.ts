import { filePauses, memoryPauses, type Pauses } from "~/agent/web/pauses.ts";
import { FileCredentialStore } from "~/auth/credentials.ts";
import { type Home, shownPath } from "~/config/home.ts";
import { spelled } from "~/config/name.ts";
import type { Settings } from "~/config/settings.ts";
import type { Clock } from "~/support/clock.ts";

export type SearchSetup = {
  off: () => Promise<readonly string[]>;
  keyOf: (id: string) => Promise<string | undefined>;
  pauses: Pauses;
};

export const freeSearch = (clock: Clock): SearchSetup => ({
  off: async () => [],
  keyOf: async () => undefined,
  pauses: memoryPauses(clock),
});

export function openSearch(home: Home, settings: Settings, clock: Clock) {
  const remedy = `Fix it, or delete it and add the keys again with ${spelled("settings")}.`;
  const keys = new FileCredentialStore(home.searchKeysFile, home.searchKeysLockFile, remedy);
  const pauses = filePauses(home.searchPausesFile, home.searchPausesLockFile, clock);
  return {
    pauses,
    off: () => settings.searchOff(),
    async keyOf(id: string) {
      const credential = await keys.read(id);
      if (!credential) return undefined;
      if (credential.type === "api_key" && typeof credential.key === "string") return credential.key;
      throw new Error(`${shownPath(home.searchKeysFile)} is damaged. ${remedy}`);
    },
    async saveKey(id: string, key: string) {
      await keys.modify(id, async () => ({ type: "api_key", key }));
      await pauses.lift(id);
    },
    async removeKey(id: string) {
      await keys.delete(id);
      await pauses.lift(id);
    },
  } satisfies SearchSetup & Record<string, unknown>;
}
