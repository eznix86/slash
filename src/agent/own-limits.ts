import type { Copy } from "~/sandbox/hidden.ts";
import { hiddenPlaces } from "~/sandbox/hidden.ts";
import { named, readOwnRules } from "~/sandbox/own-rules.ts";
import { siteRuling } from "~/sandbox/sites.ts";

type Given = {
  isOn: () => Promise<boolean>;
  isUp: () => Promise<boolean>;
  ruleFiles: readonly string[];
  slashHome: string;
  project: string | undefined;
  copy?: Copy;
};

export function ownLimits({ isOn, isUp, ruleFiles, slashHome, project, copy }: Given) {
  async function read() {
    if (!(await isOn())) return { kind: "off" } as const;
    const found = await readOwnRules(ruleFiles);
    if (found.kind === "broken")
      return { kind: "broken", say: `[sandbox: the call did not run. ${found.say}]` } as const;
    const hidden = hiddenPlaces({ hide: found.hide, slashHome, project, copy });
    return { kind: "on", isUp: await isUp(), hidden, rules: found } as const;
  }

  async function siteRefusal(host: string) {
    const limits = await read();
    if (limits.kind !== "on") return limits.kind === "broken" ? limits.say : undefined;
    const ruling = siteRuling(limits.rules, host);
    return ruling.kind === "denied"
      ? `[sandbox: no connection to ${host}: ${named(ruling.by, "sites.deny")}]`
      : undefined;
  }

  async function isUnbound() {
    const limits = await read();
    return limits.kind === "on" && limits.rules.hide.length + limits.rules.deny.length > 0;
  }

  return { read, siteRefusal, isUnbound };
}

export type OwnLimits = ReturnType<typeof ownLimits>;
