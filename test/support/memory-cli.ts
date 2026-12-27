import { testedClassifiers } from "~test/support/judge.ts";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { FauxResponseFactory, FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";
import { runCli } from "~/kernel.ts";
import { alpha } from "~test/support/providers.ts";

const calling = (name: string, args: Record<string, unknown>) =>
  fauxAssistantMessage(fauxToolCall(name, args as never), { stopReason: "toolUse" });

const remember = (args: Record<string, unknown>) => calling("remember", args);

const systems: FauxResponseFactory = ({ messages }) =>
  fauxAssistantMessage(
    JSON.stringify(messages.filter((message) => message.role === "system").map((message) => message.sections)),
  );

const given: FauxResponseFactory = ({ messages }) =>
  fauxAssistantMessage(
    JSON.stringify({
      prompt: getCurrentSystemPrompt(messages),
      tools: getCurrentTools(messages).map((tool) => tool.name),
    }),
  );

const lastResult: FauxResponseFactory = ({ messages }) => {
  const result = messages.findLast((message) => message.role === "toolResult")!;
  return fauxAssistantMessage(result.content.map((block) => ("text" in block ? block.text : "")).join(""));
};

const knows: FauxResponseFactory = ({ messages }) =>
  fauxAssistantMessage(
    getCurrentSystemPrompt(messages).includes("marker-note") ? "it knows the note" : "it has no note",
  );

const scripts: Record<string, FauxResponseStep[]> = {
  learn: [
    remember({ action: "add", note: "Tests run with bun test" }),
    remember({ action: "add", note: "The user is called Sam", global: true }),
    systems,
  ],
  revise: [
    remember({ action: "change", old: "Tests run with bun test", note: "Tests run with bun run test" }),
    remember({ action: "remove", note: "The user is called Sam", global: true }),
    fauxAssistantMessage("Done with it."),
  ],
  leak: [remember({ action: "add", note: "the password is hunter2!" }), lastResult],
  anywhere: [remember({ action: "add", note: "Answer in English" }), fauxAssistantMessage("Done with it.")],
  systems: [systems],
  given: [given],
  knows: [knows, knows],
  delegate: [calling("agent", { kind: "explore", title: "look around", task: "look" }), given, lastResult],
};

alpha.setResponses(scripts[process.env.FAUX_SCRIPT ?? "given"] ?? []);

process.exitCode = await runCli({
  argv: process.argv.slice(2),
  providers: [alpha.provider],
  testedClassifiers,
  defaultModel: { provider: "alpha", modelId: "small" },
});
