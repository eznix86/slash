import type { Context } from "@earendil-works/chord/context";
import { defineTool, type ToolExecutionApi } from "@earendil-works/pi-durable";
import { obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { said } from "~/agent/said.ts";
import { SCHEDULE_TOOL } from "~/console/components/tool-words.ts";

type Named = { title: string; text: string };

export type ScheduleControls = {
  create: (
    request: { when: string; prompt: string; title: string },
    api: ToolExecutionApi,
    context: Context,
  ) => Promise<Named>;
  list: (api: ToolExecutionApi, context: Context) => Promise<string>;
  remove: (id: string, api: ToolExecutionApi, context: Context) => Promise<Named>;
};

export function scheduleTool(controls: ScheduleControls) {
  return defineTool({
    name: SCHEDULE_TOOL,
    description:
      "Make something happen in this conversation later or at certain times. create: at each time, a message from the " +
      "program brings you the prompt, and the user can talk to you until then. Use it when the user asks, and for your " +
      "own follow-up, such as looking at a deploy again in 10 minutes. Never wait with sleep instead. when is one " +
      "local time such as 2026-01-31T09:00:30, which happens once and can be seconds ahead, or a cron expression with " +
      "five fields in local time (minute hour day month weekday), such as 0 9 * * *. For a time that depends on now, " +
      "such as in 20 minutes or tomorrow, run date first. list shows the schedules with their ids. remove ends one. " +
      "Each run costs money: before you create a repeating one that runs more often than every 10 minutes, ask the " +
      "user. Schedules run only while this chat is open or in the background, never after a restart, so tell the " +
      "user that. At most 20 per conversation.",
    parameters: obj({
      action: oneOf(["create", "list", "remove"]),
      when: opt(str({ description: "For create: the cron expression or the local time" })),
      prompt: opt(str({ description: "For create: what to do at each time, complete enough to act on later" })),
      title: opt(str({ description: "For create: a few words that name it" })),
      id: opt(str({ description: "For remove: the id" })),
    }),
    replay: "safe",
    async execute({ action, when, prompt, title, id }, api, context) {
      if (action === "list") return said(await controls.list(api, context));
      let done: Named;
      if (action === "remove") {
        if (id === undefined) throw new Error("remove needs an id");
        done = await controls.remove(id, api, context);
      } else {
        if (when === undefined || prompt === undefined || title === undefined) {
          throw new Error("create needs when, prompt and title");
        }
        done = await controls.create({ when, prompt, title }, api, context);
      }
      return { ...said(done.text), details: { title: done.title } };
    },
  });
}
