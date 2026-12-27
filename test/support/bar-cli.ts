import { testedClassifiers } from "~test/support/judge.ts";
import {
  fauxAssistantMessage,
  type FauxResponseFactory,
  fauxThinking,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "~/kernel.ts";
import { HOST_FLAG } from "~/tasks/start-host.ts";
import { notifierInto } from "~test/support/alerts.ts";
import { alpha } from "~test/support/providers.ts";
import { isSubagent, resultsIn, taskOf } from "~test/support/subagents.ts";

type Step = { gate?: string; calls?: [name: string, args: object][]; text?: string };

async function open(gate: string | undefined, signal: AbortSignal | undefined) {
  while (gate && !signal?.aborted && !(await Bun.file(gate).exists())) await Bun.sleep(20);
}

const stopped = () => fauxAssistantMessage([], { stopReason: "aborted" });

const respond: FauxResponseFactory = async (request, options) => {
  const signal = options?.signal;
  if (isSubagent(request)) {
    const task = taskOf(request);
    if (resultsIn(request).length === 0) {
      return fauxAssistantMessage(
        [fauxThinking(`Thinking about ${task}.`), fauxToolCall("bash", { command: "echo found-it" })],
        { stopReason: "toolUse" },
      );
    }
    await open(task.startsWith("wait") ? "child-go" : undefined, signal);
    return signal?.aborted ? stopped() : fauxAssistantMessage(`Report on ${task}`);
  }
  const steps = JSON.parse(process.env.STEPS ?? "[]") as Step[];
  const step = steps[request.messages.filter((message) => message.role === "assistant").length];
  await open(step?.gate, signal);
  if (signal?.aborted) return stopped();
  if (step?.calls) {
    return fauxAssistantMessage(
      step.calls.map(([name, args]) => fauxToolCall(name, args as never)),
      { stopReason: "toolUse" },
    );
  }
  return fauxAssistantMessage(step?.text ?? "Noted.");
};

if (process.argv.includes(HOST_FLAG)) appendFileSync(join(process.env.SLASH_HOME!, "host-pids"), `${process.pid}\n`);

alpha.setResponses(Array.from({ length: 60 }, () => respond));

process.exitCode = await runCli({
  notifier: notifierInto(process.env.ALERT_FILE),
  argv: process.argv.slice(2),
  providers: [alpha.provider],
  testedClassifiers,
  defaultModel: { provider: "alpha", modelId: "small" },
});
