import { testedClassifiers } from "~test/support/judge.ts";
import { plugin } from "bun";
import { fauxAssistantMessage, type FauxResponseFactory, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOST_FLAG } from "~/tasks/start-host.ts";
import { notifierInto } from "~test/support/alerts.ts";
import { clockFrom } from "~test/support/clock.ts";
import { alpha } from "~test/support/providers.ts";
import { isSubagent, offeredTo, textOf } from "~test/support/subagents.ts";

const EXPORTED = "export async function startTask(";
const HOLD_MS = 30_000;

if (process.env.CRASH_AFTER_START && !process.argv.includes(HOST_FLAG)) {
  plugin({
    name: "crash once a task has started",
    setup(build) {
      build.onLoad({ filter: /src\/tasks\/start-task\.ts$/ }, async ({ path }) => {
        const source = await Bun.file(path).text();
        if (!source.includes(EXPORTED)) throw new Error(`${path} does not export startTask`);
        const wrapped = [
          source.replace(EXPORTED, "async function directStartTask("),
          'import { crashOnce } from "~test/support/tasks-cli.ts";',
          "export const startTask = async (...given: Parameters<typeof directStartTask>) =>",
          "  crashOnce(await directStartTask(...given));",
        ];
        return { contents: wrapped.join("\n"), loader: "ts" };
      });
    },
  });
}

export function crashOnce<T>(value: T) {
  if (existsSync("crashed")) return value;
  writeFileSync("crashed", "");
  process.kill(process.pid, "SIGKILL");
  return value;
}

const respond: FauxResponseFactory = async (request, options, _state, model) => {
  const users = request.messages.flatMap((message) => (message.role === "user" ? [textOf(message.content)] : []));
  if (isSubagent(request)) return fauxAssistantMessage(`offered ${offeredTo(request).join(" ")}`);
  const asked = request.messages.findLastIndex((message) => message.role === "user");
  const results = request.messages
    .slice(asked + 1)
    .flatMap((message) => (message.role === "toolResult" ? [textOf(message.content)] : []));
  const last = users.at(-1)!;
  const calls = /^do (\[.*\])$/m.exec(last)?.[1];
  if (calls && results.length === 0) {
    return fauxAssistantMessage(
      (JSON.parse(calls) as [string, object][]).map(([name, args]) => fauxToolCall(name, args as never)),
      { stopReason: "toolUse" },
    );
  }
  if (calls) return fauxAssistantMessage(results.join("\n---\n"));
  if (last.startsWith("wait")) {
    const deadline = Date.now() + HOLD_MS;
    while (!existsSync("go") && !options?.signal?.aborted && Date.now() < deadline) await Bun.sleep(20);
    if (options?.signal?.aborted) return fauxAssistantMessage([], { stopReason: "aborted" });
  }
  return fauxAssistantMessage(`${model.id} heard ${users.length}: ${last}`);
};

if (process.argv.includes(HOST_FLAG)) appendFileSync(join(process.env.SLASH_HOME!, "host-pids"), `${process.pid}\n`);

const { runCli } = await import("~/kernel.ts");
alpha.setResponses(Array.from({ length: 40 }, () => respond));

process.exitCode = await runCli({
  notifier: notifierInto(process.env.ALERT_FILE),
  argv: process.argv.slice(2),
  providers: [alpha.provider],
  testedClassifiers,
  defaultModel: { provider: "alpha", modelId: "small" },
  clock: process.env.CLOCK_FILE ? clockFrom(process.env.CLOCK_FILE) : undefined,
});
