import { valuedBy } from "~/agent/risk/flags.ts";
import type { Invocation } from "~/agent/risk/invocations.ts";
import type { Word } from "~/agent/risk/shell.ts";
import { afterFlags, operands, texts, valueOf } from "~/agent/risk/words.ts";

const ENGINES = new Set(["docker", "podman"]);
const WAIT_OR_SIGNAL = new Set(["-t", "--time", "--timeout", "-s", "--signal"]);

export function engineCall({ program, args }: Invocation) {
  if (!ENGINES.has(program)) return undefined;
  const at = afterFlags(args, valuedBy(program));
  const engine = [program, ...texts(args.slice(0, at))].join(" ");
  const [verb, ...rest] = args[at]?.text === "container" ? args.slice(at + 1) : args.slice(at);
  return { verb: verb?.text ?? "", rest, keyOf: (name: Word) => `${engine} ${name.text}` };
}

export function containersStartedBy(invocation: Invocation) {
  const call = engineCall(invocation);
  if (!call || (call.verb !== "run" && call.verb !== "create")) return [];
  const image = afterFlags(call.rest, valuedBy(invocation.program));
  const names = valueOf(call.rest.slice(0, image), "--name");
  return names.filter((name) => !name.isDynamic).map(call.keyOf);
}

export function actsOnlyOnStarted(invocation: Invocation, made: ReadonlySet<string>) {
  const call = engineCall(invocation);
  if (!call) return false;
  const values = call.rest.filter((_, at) => WAIT_OR_SIGNAL.has(call.rest[at - 1]?.text ?? ""));
  const names = operands(call.rest).filter((word) => !values.includes(word));
  return names.length > 0 && names.every((name) => made.has(call.keyOf(name)));
}
