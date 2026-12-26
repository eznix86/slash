import type { Provider } from "@earendil-works/pi-ai/models";
import { openCatalog } from "~/models/catalog.ts";
import { FileCredentialStore } from "~/auth/credentials.ts";
import type { Home } from "~/config/home.ts";
import { type ModelChoice, openSettings } from "~/config/settings.ts";
import type { Terminal } from "~/console/terminal.ts";
import type { Alert, Notifier } from "~/support/alert.ts";
import type { Clock } from "~/support/clock.ts";
import { messageOf } from "~/support/message-of.ts";
import { runningProgram } from "~/updates/programs.ts";
import { version } from "~root/package.json";

export type AppOptions = {
  home: Home;
  providers: readonly Provider[];
  defaultModel: ModelChoice;
  terminal: Terminal;
  clock: Clock;
  notifier?: Notifier;
  release?: string;
};

export function openApp({ home, providers, defaultModel, terminal, clock, notifier, release }: AppOptions) {
  const settings = openSettings(home.settingsFile, home.settingsLockFile);
  return {
    home,
    defaultModel,
    terminal,
    clock,
    catalog: openCatalog(providers, new FileCredentialStore(home.authFile, home.authLockFile), terminal.warn),
    settings,
    notifies: notifier !== undefined,
    program: release === undefined ? undefined : { ...runningProgram, archive: release, version },
    async alert(alert: Alert) {
      try {
        if (notifier && (await settings.isOn("notifications"))) notifier(alert);
      } catch (error) {
        terminal.warn(messageOf(error));
      }
    },
  };
}

export type App = ReturnType<typeof openApp>;
