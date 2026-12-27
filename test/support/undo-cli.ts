import { testedClassifiers } from "~test/support/judge.ts";
import { fauxAssistantMessage, fauxToolCall, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { join } from "node:path";
import { runCli } from "~/kernel.ts";
import { HOST_FLAG } from "~/tasks/start-host.ts";
import { appendFileSync } from "node:fs";
import { alpha, beta, gamma } from "~test/support/providers.ts";

const calling = (name: string, args: Record<string, unknown>) =>
  fauxAssistantMessage(fauxToolCall(name, args as never), { stopReason: "toolUse" });

const heard: FauxResponseFactory = ({ messages }) =>
  fauxAssistantMessage(
    JSON.stringify(messages.flatMap((message) => (message.role === "user" ? [message.content] : []))),
  );

const command = process.env.CHANGE ?? "true";
const done = fauxAssistantMessage("Done with it.");

const broken = fauxAssistantMessage([], { stopReason: "error", errorMessage: "the model is gone" });

const stuck: FauxResponseFactory = (_context, options) =>
  new Promise((resolve) => {
    const working = setInterval(() => {}, 1000);
    options?.signal?.addEventListener("abort", () => {
      clearInterval(working);
      resolve(fauxAssistantMessage([], { stopReason: "aborted" }));
    });
  });

const scripts = {
  breaks: [calling("bash", { command }), broken],
  stays: [calling("bash", { command }), stuck],
  twice: [calling("bash", { command }), done, done],
  shell: [calling("bash", { command }), done, calling("bash", { command }), done],
  write: [calling("write", { path: "written.txt", content: "from the tool\n" }), done],
  worker: [
    calling("agent", { kind: "worker", title: "change", task: "change the file" }),
    calling("bash", { command }),
    done,
    done,
  ],
  heard: [heard],
};

if (process.argv.includes(HOST_FLAG)) appendFileSync(join(process.env.SLASH_HOME!, "host-pids"), `${process.pid}\n`);

alpha.setResponses(scripts[(process.env.FAUX_SCRIPT ?? "heard") as keyof typeof scripts] ?? []);

process.exitCode = await runCli({
  argv: process.argv.slice(2),
  providers: [alpha.provider, beta.provider, gamma],
  testedClassifiers,
  defaultModel: { provider: "alpha", modelId: "small" },
});
