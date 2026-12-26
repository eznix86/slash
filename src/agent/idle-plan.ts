const LONGEST_MARGIN_MS = 5 * 60_000;
const MARGIN_SHARE = 0.1;

export type IdleFacts = {
  threshold: number | "off";
  cacheLifeMs: number | undefined;
  request: { at: number; tokens: number } | undefined;
  isBusy: boolean;
  now: number;
};

export type IdlePlan = { kind: "never" } | { kind: "wait"; until: number } | { kind: "due" };

export function planIdle({ threshold, cacheLifeMs, request, isBusy, now }: IdleFacts): IdlePlan {
  if (threshold === "off" || cacheLifeMs === undefined || !request || isBusy) return { kind: "never" };
  const expiry = request.at + cacheLifeMs;
  if (request.tokens <= threshold || now >= expiry) return { kind: "never" };
  const until = expiry - Math.min(LONGEST_MARGIN_MS, cacheLifeMs * MARGIN_SHARE);
  return now < until ? { kind: "wait", until } : { kind: "due" };
}
