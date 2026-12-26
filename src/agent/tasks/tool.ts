import type { Context } from "@earendil-works/chord/context";
import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import { num, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { said } from "~/agent/said.ts";
import type { ModelRequest } from "~/agent/subagents/model.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import type { ModelChoice } from "~/config/settings.ts";
import { TASK_TOOL } from "~/console/components/tool-words.ts";

export const MOST_STARTED = 5;

type Named = { title: string; text: string };

export type NewTask = { title: string; prompt: string; cwd: string; folder?: string; model: ModelChoice; call: number };

export type TaskControls = {
  start: (task: NewTask) => Promise<Named>;
  list: (cwd: string) => Promise<string>;
  read: (id: number, cwd: string) => Promise<Named>;
  stop: (id: number) => Promise<Named>;
};

const DESCRIPTION =
  `Start a separate task, or see and stop tasks. A task is a background run with its own number and session, like ` +
  `${COMMAND_NAME} -b. Use start only when the user asks for a separate or independent task. Otherwise use a ` +
  "subagent or background work, which belong to this conversation. The task sees nothing of this conversation, so " +
  "the prompt must hold everything: the goal, the paths and names you know, and what to do. A task costs money on " +
  "its own and goes on after this chat closes. Do not wait for it and do not check it in a loop: " +
  `${COMMAND_NAME} tells the user when it ends. list shows the tasks of this folder and those that this ` +
  "conversation started. read shows the state of one and the end of its last answer. stop ends one that this " +
  `conversation started. At most ${MOST_STARTED} tasks started here run at once.`;

const parameters = obj({
  action: oneOf(["start", "list", "read", "stop"]),
  title: opt(str({ description: "For start: 3 to 6 words that name the task, shown to the user" })),
  prompt: opt(str({ description: "For start: the whole task, with everything it needs to know" })),
  folder: opt(str({ description: "For start: the folder to work in. Omit to use the current folder" })),
  model: opt(
    str({
      description:
        "For start, and only when the user asks for another model: a connected model as provider/id, id or name, " +
        "as / models lists it. Omit to use the model of this conversation",
    }),
  ),
  id: opt(num({ description: "For read and stop: the number of the task" })),
});

export type TaskToolOptions = {
  controls: TaskControls;
  requested: ModelRequest | undefined;
  isScheduledRun: (context: Context) => Promise<boolean>;
};

export function taskTools({ controls, requested, isScheduledRun }: TaskToolOptions) {
  async function chosenModel(name: string) {
    if (!requested) throw new Error("Only the model of this conversation is available here");
    return (await requested(name)).model;
  }

  const tool = defineTool({
    name: TASK_TOOL,
    description: DESCRIPTION,
    parameters,
    replay: "safe",
    async execute({ action, title, prompt, folder, model, id }, api, context) {
      if (action === "list") return said(await controls.list((await api.agent(context)).cwd!));
      let done: Named;
      if (action === "start") {
        if (!title?.trim()) throw new Error("start needs a title");
        if (!prompt?.trim()) throw new Error("start needs a prompt");
        if (await isScheduledRun(context)) {
          throw new Error("A scheduled run cannot start a task. Tell the user, who can ask for it.");
        }
        const agent = await api.agent(context);
        const chosen = model === undefined ? agent.model! : await chosenModel(model);
        done = await controls.start({ title, prompt, folder, cwd: agent.cwd!, model: chosen, call: api.taskId });
      } else {
        if (id === undefined) throw new Error(`${action} needs an id`);
        done = action === "stop" ? await controls.stop(id) : await controls.read(id, (await api.agent(context)).cwd!);
      }
      return { ...said(done.text), details: { title: done.title } };
    },
  });
  return defineExtension({ name: "tasks", tools: [tool] });
}
