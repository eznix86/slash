import { followed } from "~/agent/risk/place.ts";
import type { Limits } from "~/inspect/types.ts";
import { named } from "~/sandbox/own-rules.ts";
import type { OwnLimits } from "~/agent/own-limits.ts";
import { siteRuling } from "~/sandbox/sites.ts";
import { grantKey } from "~/sandbox/types.ts";

type Asking = { granted: () => Promise<string[]>; wants?: (host: string) => void };

export async function inspectLimits(own: OwnLimits | undefined, { granted, wants }: Asking): Promise<Limits> {
  const limits = await own?.read();
  if (!limits || limits.kind === "off") {
    const none = () => undefined;
    return { isBare: true, hiddenBy: none, siteBar: async () => undefined, deniedBy: none };
  }
  if (limits.kind === "broken") {
    const why = "the sandbox rules cannot be read";
    return { isBare: false, hiddenBy: () => why, siteBar: async () => why, deniedBy: () => why };
  }
  const { hidden, rules, isUp } = limits;
  const deniedBy = (host: string) => {
    const ruling = siteRuling(rules, host);
    return ruling.kind === "denied" ? `not fetched: ${named(ruling.by, "sites.deny")}` : undefined;
  };
  return {
    deniedBy,
    isBare: !isUp,
    hiddenBy(path) {
      const by = hidden.by(path) ?? hidden.by(followed(path));
      return by ? `not read: ${named(by, "files.hide")}` : undefined;
    },
    async siteBar(host) {
      const denied = deniedBy(host);
      if (denied !== undefined || !isUp) return denied;
      const isAllowed =
        siteRuling(rules, host).kind === "allowed" ||
        (await granted()).includes(grantKey({ kind: "site", value: host }));
      if (isAllowed) return undefined;
      wants?.(host);
      return `the sandbox has not allowed ${host}`;
    },
  };
}
