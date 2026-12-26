import { appendFileSync } from "node:fs";
import { fauxAssistantMessage, type FauxResponseFactory, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";

export type Request = Parameters<FauxResponseFactory>[0];

export function textOf(content: unknown) {
  if (typeof content === "string") return content;
  return (content as { text?: string }[]).map((block) => block.text ?? "").join("");
}

export const isSubagent = ({ messages }: Request) => getCurrentSystemPrompt(messages).includes("You are a subagent");

export const taskOf = ({ messages }: Request) => textOf(messages.find((message) => message.role === "user")!.content);

export const offeredTo = ({ messages }: Request) => getCurrentTools(messages).map((tool) => tool.name);

export const resultsIn = ({ messages }: Request) =>
  messages.flatMap((message) =>
    message.role === "toolResult" ? [{ text: textOf(message.content), isError: message.isError }] : [],
  );

export function calling(...calls: [name: string, args: object][]) {
  return fauxAssistantMessage(
    calls.map(([name, args]) => fauxToolCall(name, args as never)),
    { stopReason: "toolUse" },
  );
}

export const handOver = (
  ...tasks: { kind?: "explore" | "worker"; title?: string; task: string; model?: string; background?: boolean }[]
) => calling(...tasks.map((task) => ["agent", { kind: "explore", title: task.task, ...task }] as [string, object]));

type Step = ReturnType<FauxResponseFactory>;

export type Play = {
  parent: (request: Request, ...rest: Rest) => Step;
  child: (request: Request, ...rest: Rest) => Step;
};

type Rest = FauxResponseFactory extends (request: Request, ...rest: infer R) => unknown ? R : never;

export function play({ parent, child }: Play): FauxResponseFactory {
  return (request, ...rest) => (isSubagent(request) ? child : parent)(request, ...rest);
}

export const reportsResults = (request: Request) =>
  fauxAssistantMessage(
    resultsIn(request)
      .map((result) => result.text)
      .join("\n"),
  );

export const handingOver =
  (...tasks: Parameters<typeof handOver>) =>
  (request: Request) =>
    resultsIn(request).length === 0 ? handOver(...tasks) : reportsResults(request);

const done = fauxAssistantMessage("Done with it.");

export const threeAgents = [
  { task: "find the callers" },
  { kind: "worker" as const, task: "read the helpers" },
  { kind: "worker" as const, task: "fix the parser" },
];

const waitForGo = "while [ ! -f go ] && [ $SECONDS -lt 40 ]; do touch running-$$; sleep 0.05; done; echo went";

export function agentsScript() {
  return play({
    parent: (request) => (resultsIn(request).length === 0 ? handOver(...threeAgents) : done),
    child: (request) => {
      const task = taskOf(request);
      const steps = resultsIn(request).length;
      appendFileSync("children", `${task}\n`);
      if (task === "find the callers") {
        return steps === 0 ? calling(["grep", { pattern: "openAgent" }]) : fauxAssistantMessage("Two callers.");
      }
      appendFileSync("asked", `${task}\n`);
      if (steps === 0) return calling(["bash", { command: waitForGo }]);
      return fauxAssistantMessage(`Report on ${task}: ${resultsIn(request)[0]!.text.split("\n")[0]}`);
    },
  });
}
