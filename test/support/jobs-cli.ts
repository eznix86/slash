import { testedClassifiers } from "~test/support/judge.ts";
import { fauxAssistantMessage, type FauxResponseFactory, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "~/kernel.ts";
import { HOST_FLAG } from "~/tasks/start-host.ts";
import { notifierInto } from "~test/support/alerts.ts";
import { clockFrom } from "~test/support/clock.ts";
import { alpha } from "~test/support/providers.ts";
import { isSubagent, resultsIn, taskOf, textOf } from "~test/support/subagents.ts";

export const NOTICE = "[A message from the program, not from the user]";

const respond: FauxResponseFactory = async (request, options) => {
  const users = request.messages.flatMap((message) => (message.role === "user" ? [textOf(message.content)] : []));
  appendFileSync("heard", `${JSON.stringify(users)}\n`);
  if (isSubagent(request)) {
    while (taskOf(request).startsWith("wait") && !options?.signal?.aborted && !(await Bun.file("go").exists())) {
      await Bun.sleep(20);
    }
    if (options?.signal?.aborted) return fauxAssistantMessage([], { stopReason: "aborted" });
    return fauxAssistantMessage(`Report on ${taskOf(request)}`);
  }
  const calls = JSON.parse(process.env.JOB_CALLS ?? "[]") as [string, object][];
  const last = users.at(-1)!;
  const results = resultsIn(request);
  const held = last.startsWith(NOTICE) ? process.env.HOLD_NOTICE : results.length > 0 && process.env.HOLD_ANSWER;
  if (held) {
    while (!options?.signal?.aborted && !(await Bun.file("answer").exists())) await Bun.sleep(20);
    if (options?.signal?.aborted) return fauxAssistantMessage([], { stopReason: "aborted" });
    if ((await Bun.file("answer").text()) === "fail") {
      return fauxAssistantMessage([], { stopReason: "error", errorMessage: "the model is gone" });
    }
  }
  if (last.startsWith(NOTICE)) return fauxAssistantMessage(`Heard: ${last.slice(NOTICE.length + 1)}`);
  const later = JSON.parse(process.env.LATER_CALLS ?? "[]") as [string, object][];
  const due = results.length === 0 ? calls : results.length === calls.length ? later : [];
  if (due.length > 0 && users.length === 1) {
    return fauxAssistantMessage(
      due.map(([name, args]) => fauxToolCall(name, args as never)),
      { stopReason: "toolUse" },
    );
  }
  return fauxAssistantMessage(last === "go" ? "Started." : `Answer to ${last}`);
};

if (process.argv.includes(HOST_FLAG)) {
  appendFileSync(join(process.env.SLASH_HOME!, "host-pids"), `${process.pid}\n`);
  appendFileSync(join(process.env.SLASH_HOME!, "host-zones"), `${process.env.TZ ?? "none"}\n`);
}

alpha.setResponses(Array.from({ length: 40 }, () => respond));

process.exitCode = await runCli({
  notifier: notifierInto(process.env.ALERT_FILE),
  argv: process.argv.slice(2),
  providers: [alpha.provider],
  testedClassifiers,
  defaultModel: { provider: "alpha", modelId: "small" },
  clock: process.env.CLOCK_FILE ? clockFrom(process.env.CLOCK_FILE) : undefined,
});
