import { followed } from "~/agent/risk/place.ts";
import type { Limits } from "~/inspect/types.ts";
import { named } from "~/sandbox/own-rules.ts";
import type { OwnLimits } from "~/agent/own-limits.ts";
import { siteRuling } from "~/sandbox/sites.ts";
import { grantKey } from "~/sandbox/types.ts";

export async function inspectLimits(own: OwnLimits | undefined, granted: () => Promise<string[]>): Promise<Limits> {
  const limits = await own?.read();
  if (!limits || limits.kind === "off") {
    return { isBare: true, hiddenBy: () => undefined, siteBar: async () => undefined };
  }
  if (limits.kind === "broken") {
    const why = "the sandbox rules cannot be read";
    return { isBare: false, hiddenBy: () => why, siteBar: async () => why };
  }
  const { hidden, rules } = limits;
  return {
    isBare: false,
    hiddenBy(path) {
      const by = hidden.by(path) ?? hidden.by(followed(path));
      return by ? `not read: ${named(by, "files.hide")}` : undefined;
    },
    async siteBar(host) {
      const ruling = siteRuling(rules, host);
      if (ruling.kind === "denied") return `not fetched: ${named(ruling.by, "sites.deny")}`;
      const isAllowed =
        ruling.kind === "allowed" || (await granted()).includes(grantKey({ kind: "site", value: host }));
      return isAllowed ? undefined : "the sandbox has not allowed this site";
    },
  };
}
