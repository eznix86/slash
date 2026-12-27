import { testedClassifiers } from "~test/support/judge.ts";
import { writeFileSync } from "node:fs";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { FauxResponseFactory, FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";
import { runCli } from "~/kernel.ts";
import { alpha } from "~test/support/providers.ts";

type Calls = [name: string, args: Record<string, unknown>][];

const calling = (calls: Calls) =>
  fauxAssistantMessage(
    calls.map(([name, args]) => fauxToolCall(name, args as never)),
    { stopReason: "toolUse" },
  );

const said = (role: "toolResult" | "user", { messages }: Parameters<FauxResponseFactory>[0]) =>
  JSON.stringify(
    messages
      .filter((message) => message.role === role)
      .map(({ content }) =>
        typeof content === "string" ? content : content.map((block) => ("text" in block ? block.text : "")).join(""),
      ),
  );

const results: FauxResponseFactory = (context) => {
  const told = process.env.FAUX_TOLD ? `\n${said("user", context)}` : "";
  writeFileSync("results.json", said("toolResult", context));
  return fauxAssistantMessage(`${said("toolResult", context)}${told}`);
};

const given: FauxResponseFactory = ({ messages }) => {
  const prompt = getCurrentSystemPrompt(messages);
  const tools = getCurrentTools(messages).map(({ name, description, parameters }) => ({
    name,
    description,
    parameters,
  }));
  writeFileSync("given.json", JSON.stringify({ prompt, tools }));
  return fauxAssistantMessage("Noted.");
};

const calls = JSON.parse(process.env.FAUX_CALLS ?? "[]") as Calls[];
const judged = process.env.FAUX_JUDGE ? [fauxAssistantMessage(process.env.FAUX_JUDGE)] : [];
const thenGiven = Array<FauxResponseStep>(Number(process.env.FAUX_THEN_GIVEN ?? 0)).fill(given);
const [first, ...more] = calls.map(calling);
const last = thenGiven.length > 0 ? thenGiven : [results];
const steps: FauxResponseStep[] = first ? [first, ...judged, ...more, results, ...last] : [given];
alpha.setResponses(steps);

process.exitCode = await runCli({
  argv: process.argv.slice(2),
  providers: [alpha.provider],
  testedClassifiers,
  defaultModel: { provider: "alpha", modelId: "small" },
});
