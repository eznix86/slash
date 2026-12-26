import { eachChange } from "~/agent/changes.ts";
import type { Conversation } from "~/agent/conversation.ts";
import type { Respond } from "~/console/question-panel.ts";
import type { Terminal } from "~/console/terminal.ts";
import { abortOnCtrlC } from "~/support/interrupt.ts";
import { messageOf } from "~/support/message-of.ts";
import type { Question } from "~/support/question.ts";

export type FollowOptions = { from?: string; stop: () => void };

type AtPrompt = { from?: string; gone?: AbortSignal; sendAway?: (draft: string) => void };

async function stopAgents(conversation: Conversation) {
  const { jobs } = await conversation.status();
  for (const job of jobs.filter((one) => one.kind === "agent")) await conversation.stopJobs("user", job.id);
}

export function followQuestions(conversation: Conversation, terminal: Terminal, { from, stop }: FollowOptions) {
  let isDone = false;
  let onChange = (_questions: Question[]) => {};
  const warn = (error: unknown) => terminal.warn(messageOf(error));

  const respond: Respond = (question, answer) => {
    if (answer.kind !== "stop") {
      return conversation.answer(question.id, answer).catch((error) => {
        warn(error);
        throw error;
      });
    }
    stop();
    void stopAgents(conversation).catch(warn);
  };

  void eachChange(
    (...after) => conversation.questions(...after),
    (questions) => {
      if (isDone) return "stop";
      terminal.showQuestions(
        from === undefined ? questions : questions.map((one) => ({ ...one, by: one.by ?? from })),
        respond,
      );
      onChange(questions);
    },
  ).catch(() => {});

  return {
    onChange: (listener: (questions: Question[]) => void) => void (onChange = listener),
    [Symbol.dispose]() {
      isDone = true;
      terminal.showQuestions([]);
    },
  };
}

export async function answerAtPrompt(terminal: Terminal, conversation: Conversation, prompt: AtPrompt) {
  const { from, gone, sendAway } = prompt;
  const done = Promise.withResolvers<"answered" | "left">();
  const depart = () => done.reject(gone!.reason);
  gone?.addEventListener("abort", depart);
  using _cursor = terminal.hideCursor();
  using _keys = terminal.watchKeys("kept");
  using _away = sendAway && terminal.onSendAway(sendAway);
  await using _interrupt = abortOnCtrlC(async () => done.resolve("left"));
  const stop = () => void conversation.abort().catch(() => {});
  using asked = followQuestions(conversation, terminal, { from, stop });
  asked.onChange((questions) => void (questions.length === 0 && done.resolve("answered")));
  try {
    return await done.promise;
  } finally {
    gone?.removeEventListener("abort", depart);
  }
}
