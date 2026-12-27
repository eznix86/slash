import { testedClassifiers } from "~test/support/judge.ts";
import { fauxAssistantMessage, type FauxResponseFactory, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "~/kernel.ts";
import { HOST_FLAG } from "~/tasks/start-host.ts";
import { clockFrom } from "~test/support/clock.ts";
import { alpha } from "~test/support/providers.ts";
import { textOf } from "~test/support/subagents.ts";

function calling(name: string, args: Record<string, string>) {
  return fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
}

const respond: FauxResponseFactory = async ({ messages }, options) => {
  if (JSON.stringify(messages[0]).includes("context summarization assistant")) {
    appendFileSync("summaries", `${JSON.stringify(messages[1])}\n`);
    while (existsSync("held") && !options?.signal?.aborted) await Bun.sleep(20);
    if (options?.signal?.aborted) return fauxAssistantMessage([], { stopReason: "aborted" });
    return fauxAssistantMessage("What happened so far.");
  }
  const last = textOf(messages.findLast((message) => message.role === "user")!.content);
  appendFileSync("retentions", `${last.slice(0, 12)}=${options?.cacheRetention}\n`);
  const steps = messages.filter((message) => message.role === "toolResult").length;
  if (last === "watch" && steps < 3) {
    return calling("bash", { command: "printf 'word %.0s' $(seq 1 8000)" });
  }
  if (last === "watch" && steps === 3) {
    return calling("schedule", { action: "create", when: "0 9 1 1 *", title: "new year", prompt: "greet" });
  }
  if (last === "work") {
    while (!existsSync("go") && !options?.signal?.aborted) await Bun.sleep(20);
    if (existsSync("broken")) return fauxAssistantMessage([], { stopReason: "error", errorMessage: "bad request" });
  }
  return fauxAssistantMessage(`Heard ${last.slice(0, 12)}`);
};

for (const model of alpha.provider.getModels()) Object.assign(model, { promptCache: { short: 300, long: 3600 } });

if (process.argv.includes(HOST_FLAG)) {
  appendFileSync(join(process.env.SLASH_HOME!, "host-pids"), `${process.pid}\n`);
}

alpha.setResponses(Array.from({ length: 40 }, () => respond));

process.exitCode = await runCli({
  argv: process.argv.slice(2),
  providers: [alpha.provider],
  testedClassifiers,
  defaultModel: { provider: "alpha", modelId: "small" },
  clock: process.env.CLOCK_FILE ? clockFrom(process.env.CLOCK_FILE) : undefined,
});
