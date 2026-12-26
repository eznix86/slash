import { actsOnlyOnStarted, engineCall } from "~/agent/risk/containers.ts";
import { valuedBy } from "~/agent/risk/flags.ts";
import type { Invocation } from "~/agent/risk/invocations.ts";
import type { Folders } from "~/agent/risk/place.ts";
import { afterFlags, has, texts } from "~/agent/risk/words.ts";

const STOPPERS = new Map([
  ["launchctl", ["bootout", "unload", "remove", "kill", "stop", "disable"]],
  ["systemctl", ["stop", "restart", "disable", "kill", "mask", "poweroff", "reboot"]],
  ["docker", ["stop", "kill", "rm"]],
  ["podman", ["stop", "kill", "rm"]],
]);

export function stops(invocation: Invocation, { made }: Folders) {
  const { program, args, variables } = invocation;
  if (program === "shutdown" || program === "reboot" || program === "halt") return true;
  const words = texts(args);
  if (program === "kill") {
    if (has(args, "-0", "-l", "-L")) return false;
    const own = (text: string) => {
      const name = /^\$\{?([A-Za-z_]\w*)\}?$/.exec(text)?.[1];
      return /^%|^\$[!$]$/.test(text) || (name !== undefined && variables.get(name)?.text === "$!");
    };
    const targets = words[0]?.startsWith("-") ? words.slice(words[0] === "-s" ? 2 : 1) : words;
    return targets.some((target) => !own(target));
  }
  if (program === "pkill" || program === "killall") return true;
  if (program === "brew" && words[0] === "services") return /^(stop|restart|kill)$/.test(words[1] ?? "");
  const at = afterFlags(args, valuedBy(program));
  const verb = engineCall(invocation)?.verb ?? args[at]?.text;
  if (verb === undefined || !STOPPERS.get(program)?.includes(verb)) return false;
  return !actsOnlyOnStarted(invocation, made);
}
