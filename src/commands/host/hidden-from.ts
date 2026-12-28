import { join } from "node:path";
import type { App } from "~/app.ts";
import { readOwnRules } from "~/sandbox/own-rules.ts";
import { RULES_FILE } from "~/sandbox/rule-files.ts";

export async function hiddenFrom({ settings, home }: App, folderHome: string) {
  if ((await settings.optionOf("sandbox")) === "off") return [];
  const found = await readOwnRules([home.directory, folderHome].map((folder) => join(folder, RULES_FILE)));
  return found.kind === "read" ? found.hide.map(({ value }) => value) : [];
}
