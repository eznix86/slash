import { spelled } from "~/config/name.ts";

const OAUTH_FAILED = /OAuth (refresh|auth derivation) failed/i;
const UNREACHED =
  /fetch failed|unable to connect|connection (error|refused)|socket (hang up|connection was closed)|timed? ?out|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT/i;

const STEPS = [
  { failure: /Start it with/, step: undefined },
  {
    failure: /usage limit|rate.?limit|quota|too many requests|\b429\b/i,
    step: `Wait, or choose another model with ${spelled("models")}.`,
  },
  {
    failure: UNREACHED,
    step: "Check your network, then ask again.",
  },
  {
    failure: OAUTH_FAILED,
    step: `Check your network. If it works, run ${spelled("providers")} to sign in again.`,
  },
  {
    failure: /authentication_error|invalid.{0,3}api.{0,3}key|\b401\b/i,
    step: `Run ${spelled("providers")} to sign in again.`,
  },
];

export function withStep(detail: string) {
  const step = STEPS.find(({ failure }) => failure.test(detail))?.step;
  return step ? `${detail.replace(/\.$/, "")}. ${step}` : detail;
}
