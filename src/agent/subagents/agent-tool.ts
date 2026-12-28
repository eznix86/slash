import { type Context, withAbortSignal } from "@earendil-works/chord/context";
import {
  configure,
  type Conversation,
  defineTool,
  type EntryId,
  type Extension,
  type ToolExecutionApi,
  type Tx,
} from "@earendil-works/pi-durable";
import { bool, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { pinnedMachine } from "~/agent/machines/addressing.ts";
import { type Current, CurrentMachineDoc } from "~/agent/machines/current.ts";
import { type AgentSlots, childOf, holdSlot } from "~/agent/jobs/agent-job.ts";
import type { ConversationJobs } from "~/agent/jobs/conversation-jobs.ts";
import type { compactionFor } from "~/agent/compaction.ts";
import { SubagentDoc } from "~/agent/questions/approval.ts";
import { SubagentCard } from "~/agent/subagents/card.ts";
import type { FrontSubagents } from "~/agent/subagents/front.ts";
import { stoppedAgent } from "~/agent/jobs/front-calls.ts";
import { type Kind, KINDS } from "~/agent/subagents/kinds.ts";
import type { ModelRequest, RequestedModel, SubagentDefault } from "~/agent/subagents/model.ts";
import { countSteps, followSteps } from "~/agent/subagents/progress.ts";
import { reportFrom } from "~/agent/subagents/report.ts";
import { usedTheWeb } from "~/agent/web/use.ts";
import { AGENT_TOOL, type AgentProgress } from "~/console/components/agent-progress.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import { messageOf } from "~/support/message-of.ts";

const DESCRIPTION =
  "Hand one task to a subagent and get its short report back. The subagent starts fresh: it has the folder and the " +
  "AGENTS.md files, not this conversation. So the task text must hold everything it needs: the goal, the paths and " +
  "names you already know, and what to report. Kind explore reads and searches and cannot change anything. Kind " +
  "worker has all coding tools. Worth it for wide reading, and for independent parts that can run side by side: make " +
  "several calls in one message, three run at once and further ones wait. Not worth it for a small lookup, or for " +
  "work that needs the talk so far. Workers that run side by side must not change the same files. Set background to " +
  "true for wide research while you do other work: the call returns an id at once, and you get a message with the " +
  "report when the subagent ends. Then do the other work, or end your answer. Never wait for it in a loop.";

const LONGEST_TITLE = 60;

const parameters = obj({
  kind: oneOf([...KINDS]),
  title: str({ description: "3 to 6 words that name the task, shown to the user" }),
  task: str({ description: "The whole task, with everything the subagent needs to know" }),
  model: opt(
    str({
      description:
        "A connected model as provider/id, found with available_models. Name one when the user asks for it. " +
        "On your own, name a cheaper one for a simple search or a stronger one for hard work, and only when that " +
        "is clearly useful. Otherwise omit it: the subagent then runs on the model that the user set for " +
        "its kind, or else on the model of this conversation",
    }),
  ),
  background: opt(bool({ description: "Run in the background and return at once" })),
});

export type AgentToolOptions = {
  compactionFor: (window: number) => ReturnType<typeof compactionFor>;
  child: (id: Conversation["id"], context: Context) => Promise<Conversation>;
  extensionsFor: (kind: Kind) => Extension[];
  requested: ModelRequest | undefined;
  preferred: SubagentDefault | undefined;
  takeSlot: AgentSlots;
  front: FrontSubagents;
  startInBackground: ConversationJobs["startAgent"];
};

export function agentTool(options: AgentToolOptions) {
  const { child, extensionsFor, requested, preferred, takeSlot, startInBackground } = options;

  async function chosenModel(kind: Kind, name: string | undefined) {
    if (name === undefined) return preferred?.(kind);
    if (!requested) throw new Error("Only the model of this conversation is available here");
    return requested(name);
  }

  type Start = { kind: Kind; title: string; chosen: RequestedModel | undefined; machine: Current | undefined };

  function childConfigurer({ kind, title, chosen, machine }: Start, api: ToolExecutionApi<AgentProgress>) {
    return async (tx: Tx, id: Conversation["id"]) => {
      (await tx.doc(SubagentDoc, id)).title = title;
      if (machine) (await tx.doc(CurrentMachineDoc, id)).machine = machine;
      const shown = cut(flatten(clean(title)), LONGEST_TITLE);
      Object.assign(await tx.doc(SubagentCard, id), { kind, title: shown, startedAt: api.now() });
      const window = chosen && api.models.getModel(chosen.model.provider, chosen.model.modelId)?.contextWindow;
      await configure(tx, id, {
        extensions: extensionsFor(kind),
        ...(chosen ? { model: chosen.model, thinkingLevel: chosen.thinking } : {}),
        ...(window ? { compaction: { enabled: true, ...options.compactionFor(window) } } : {}),
      });
    };
  }

  function childId(start: Start, api: ToolExecutionApi<AgentProgress>, context: Context) {
    return api.commit(async (tx) => {
      const existing = await childOf(tx, api.taskId);
      if (existing !== undefined) return existing;
      const { id } = await tx.createConversation({ ownership: { kind: "task", taskId: api.taskId } });
      await childConfigurer(start, api)(tx, id);
      return id;
    }, context);
  }

  return defineTool({
    name: AGENT_TOOL,
    description: DESCRIPTION,
    parameters,
    replay: "safe",
    async execute({ kind, title, task, model, background }, api: ToolExecutionApi<AgentProgress>, context) {
      const machine = await pinnedMachine(api, context);
      if (background) {
        const configureChild = childConfigurer({ kind, title, chosen: await chosenModel(kind, model), machine }, api);
        const job = await startInBackground({ title, task }, configureChild, api, context);
        const text = `Started in the background as subagent ${job}. You get its report when it ends.`;
        return { output: [{ type: "text", text }], details: { kind: "background" } };
      }
      using stopped = options.front.enter(api.taskId);
      const untilStopped = withAbortSignal(stopped.signal, context);
      let startedAt = Date.now();
      let conversation: Conversation | undefined;

      async function ended(reason?: string) {
        const steps = conversation ? await countSteps(conversation, context) : 0;
        const seconds = (Date.now() - startedAt) / 1000;
        const child = conversation?.id;
        const usedWeb = child !== undefined && (await api.commit((tx) => usedTheWeb(tx, child), context));
        const why = reason === undefined ? {} : { reason };
        return { kind: "ended" as const, steps, seconds, ...why, ...(usedWeb ? { usedWeb } : {}) };
      }

      async function failed(reason: string) {
        const text = `The subagent failed: ${reason}`;
        return { isError: true, output: [{ type: "text" as const, text }], details: await ended(reason) };
      }

      async function stoppedByUser() {
        const { steps, seconds, usedWeb } = await ended();
        const result = stoppedAgent({ steps, seconds });
        return { ...result, details: { ...result.details, ...(usedWeb && { usedWeb }) } };
      }

      try {
        using _slot = await takeSlot(api.taskId, untilStopped, () => api.details({ kind: "waiting" }, context));
        await api.commit((tx) => holdSlot(tx, api.conversationId, api.taskId), context);
        startedAt = Date.now();
        await api.details({ kind: "running", steps: 0, startedAt }, context);
        const id = await childId({ kind, title, chosen: await chosenModel(kind, model), machine }, api, context);
        conversation = await child(id, context);
        const progress = await followSteps(
          conversation,
          (now) => api.details({ kind: "running", startedAt, ...now }, context),
          context,
        );
        let settled;
        try {
          const request = { type: "input", content: task, requestId: `agent:${api.taskId}` } as const;
          stopped.signal.throwIfAborted();
          const submission = await (await api.conversation(id, context))!.submit(request, context);
          settled = await submission.wait(untilStopped);
        } finally {
          await progress.stop();
        }
        const report = await reportFrom(settled, (answer) => entryAt(conversation!, answer, context));
        if (report.kind === "failed") return await failed(report.reason);
        return { output: [{ type: "text", text: report.text }], details: await ended() };
      } catch (error) {
        context.abortSignal?.throwIfAborted();
        await conversation?.abort(context);
        if (stopped.signal.aborted) return await stoppedByUser();
        return await failed(messageOf(error));
      }
    },
  });
}

async function entryAt(conversation: Conversation, answer: EntryId, context: Context) {
  const only = { minEntryId: answer, maxEntryId: answer };
  return (await conversation.entries(only, 1, undefined, context)).items[0];
}
