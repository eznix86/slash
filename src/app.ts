import type { Provider } from "@earendil-works/pi-ai/models";
import { openSearch } from "~/agent/web/search-setup.ts";
import { openCatalog } from "~/models/catalog.ts";
import { FileCredentialStore } from "~/auth/credentials.ts";
import type { Home } from "~/config/home.ts";
import { type ModelChoice, openSettings } from "~/config/settings.ts";
import type { Terminal } from "~/console/terminal.ts";
import type { InspectGuard } from "~/agent/questions/inspections.ts";
import { JUDGE_TABLE, type ListedJudge, OFFERED_JUDGES, type OfferedJudge } from "~/models/judge-models.ts";
import { MAIN_TABLE } from "~/models/main-models.ts";
import type { Alert, Notifier } from "~/support/alert.ts";
import type { Clock } from "~/support/clock.ts";
import { messageOf } from "~/support/message-of.ts";
import { runningProgram } from "~/updates/programs.ts";
import { version } from "~root/package.json";

type InspectFrom = InspectGuard["from"];

export type AppOptions = {
  home: Home;
  providers: readonly Provider[];
  defaultModel: ModelChoice;
  judgeTable?: readonly ListedJudge[];
  inspectFrom?: InspectFrom;
  mainTable?: readonly ModelChoice[];
  offeredJudges?: readonly OfferedJudge[];
  terminal: Terminal;
  clock: Clock;
  notifier?: Notifier;
  release?: string;
};

export function openApp(options: AppOptions) {
  const { home, providers, defaultModel, terminal, clock, notifier, release } = options;
  const { judgeTable = JUDGE_TABLE, offeredJudges = OFFERED_JUDGES, mainTable = MAIN_TABLE } = options;
  const settings = openSettings(home.settingsFile, home.settingsLockFile);
  return {
    home,
    defaultModel,
    judgeTable,
    inspectFrom: options.inspectFrom,
    mainTable,
    offeredJudges,
    terminal,
    clock,
    catalog: openCatalog(providers, new FileCredentialStore(home.authFile, home.authLockFile), terminal.warn),
    settings,
    search: openSearch(home, settings, clock),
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
