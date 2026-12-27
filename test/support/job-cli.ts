import { testedClassifiers } from "~test/support/judge.ts";
import { fauxAssistantMessage, type FauxResponseFactory, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "~/kernel.ts";
import { HOST_FLAG } from "~/tasks/start-host.ts";
import { notifierInto } from "~test/support/alerts.ts";
import { alpha } from "~test/support/providers.ts";
import { textOf } from "~test/support/subagents.ts";

const HOLD_MS = 30_000;

const bash = (command: string, behind?: string) => {
  const calls = [fauxToolCall("bash", { command })];
  if (behind) calls.push(fauxToolCall("bash", { command: behind, background: true }));
  return fauxAssistantMessage(calls, { stopReason: "toolUse" });
};

const respond: FauxResponseFactory = async (request, options) => {
  const asked = request.messages.findLastIndex((message) => message.role === "user");
  const message = request.messages[asked]!;
  const last = message.role === "user" ? textOf(message.content) : "";
  const ran = request.messages.slice(asked + 1).some((each) => each.role === "toolResult");
  const system = JSON.stringify(request.messages.filter((each) => each.role === "system"));
  appendFileSync("heard", `${JSON.stringify({ last, system })}\n`);
  const isSolving = last.includes("could not be merged");
  const isNotice = last.startsWith("[A message from the program");
  const command = isSolving ? process.env.JOB_SOLVES : isNotice ? undefined : process.env.JOB_RUNS;
  if (command && !ran) return bash(command, process.env.JOB_BACKGROUND);
  if (process.env.JOB_HOLDS) {
    const deadline = Date.now() + HOLD_MS;
    while (!existsSync("go") && !options?.signal?.aborted && Date.now() < deadline) await Bun.sleep(20);
    if (options?.signal?.aborted) return fauxAssistantMessage([], { stopReason: "aborted" });
  }
  if (process.env.JOB_FAILS) {
    return fauxAssistantMessage([], { stopReason: "error", errorMessage: "the model is gone" });
  }
  return fauxAssistantMessage(`# The work is done.\n\nchecked: nothing`);
};

if (process.argv.includes(HOST_FLAG)) appendFileSync(join(process.env.SLASH_HOME!, "host-pids"), `${process.pid}\n`);

alpha.setResponses(Array.from({ length: 40 }, () => respond));

process.exitCode = await runCli({
  notifier: notifierInto(process.env.ALERT_FILE),
  argv: process.argv.slice(2),
  providers: [alpha.provider],
  testedClassifiers,
  defaultModel: { provider: "alpha", modelId: "small" },
});
