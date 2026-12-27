import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import { arr, bool, obj, opt, str } from "@earendil-works/pi-schema";
import { type QuestionDesk, REPLY_WAKES, replyTo } from "~/agent/questions/desk.ts";
import { ASK_TOOL } from "~/console/components/tool-words.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import type { Reply } from "~/support/question.ts";

const LONGEST_TITLE = 100;

const DESCRIPTION =
  "Ask the user one question with 2 to 4 choices and wait for the answer. Use it only when a decision is really " +
  "the user's and the answer changes what happens next. Do not use it for things that you can find out yourself, " +
  "or to ask for permission to go on. Put the choice that you recommend first. The user can also write an answer " +
  "of their own, or give none.";

const parameters = obj({
  question: str({ description: "One short question" }),
  choices: arr(
    obj({
      label: str({ description: "A short label, a few words" }),
      explanation: str({ description: "One line on what this choice means" }),
    }),
    { description: "2 to 4 choices, the recommended one first. Do not add one for something else" },
  ),
  several: opt(bool({ description: "Set to true when the user may choose more than one" })),
});

const NOBODY =
  "Nobody can answer here: this run has no terminal to ask on. Do not ask again. Go on with what is safe, " +
  "or say in your answer what you need to know.";

const NO_ANSWER =
  "The user gave no answer. Do not ask the same again: go on in a way that is safe to undo, or say in your " +
  "answer what you need to know.";

function told(reply: Reply) {
  switch (reply.kind) {
    case "chosen": {
      const chosen = reply.labels.length > 0 ? [`The user chose: ${reply.labels.join(", ")}`] : [];
      const written = reply.other ? [`The user wrote: ${reply.other}`] : [];
      return { text: [...chosen, ...written].join("\n"), shown: [...reply.labels, reply.other].filter(Boolean) };
    }
    case "dismissed":
    case "once":
    case "always":
    case "everywhere":
    case "refused":
    case "goOn":
      return { text: NO_ANSWER, shown: ["no answer"] };
    case "nobody":
      throw new Error(NOBODY);
  }
}

export function askTool({ desk, person }: { desk: QuestionDesk; person: boolean }) {
  const tool = defineTool({
    name: ASK_TOOL,
    description: DESCRIPTION,
    parameters,
    replay: "safe",
    async execute({ question, choices, several = false }, api, context) {
      const reply = await replyTo(api, context);
      if (reply) {
        const { text, shown } = told(reply);
        const title = cut(flatten(clean(`${question} · ${shown.join(", ")}`)), LONGEST_TITLE);
        return { output: [{ type: "text" as const, text }], details: { title } };
      }
      if (!person) throw new Error(NOBODY);
      if (!question.trim()) throw new Error("Ask a question");
      if (choices.length < 2 || choices.length > 4) throw new Error("Give 2 to 4 choices");
      await desk.ask(api.taskId, { kind: "choice", question, choices: [...choices], several }, context);
      return { kind: "sleep" as const, signals: REPLY_WAKES };
    },
  });
  return defineExtension({ name: "ask-user", tools: [tool] });
}
