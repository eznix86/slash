import type { Context } from "@earendil-works/chord/context";
import { defineTool, type ToolExecutionApi } from "@earendil-works/pi-durable";
import { obj, opt, str } from "@earendil-works/pi-schema";
import { currentMachine } from "~/agent/machines/current.ts";
import {
  agreement,
  answered,
  formOf,
  MARK_WORDS,
  type Managing,
  shownFolder,
  titled,
  WEAKENS,
} from "~/agent/machines/form.ts";
import { changed } from "~/agent/questions/on-machine.ts";
import { EDIT_MACHINE_TOOL } from "~/console/components/tool-words.ts";
import { testConnection } from "~/machines/connections.ts";
import { losingProtection } from "~/machines/production.ts";
import { checkedMachine, type Machine, machineName, productionMark, refuseTaken, Stale } from "~/machines/store.ts";

const DESCRIPTION =
  "Change the host, name or start folder of a saved machine. Give only what changes. It shows the user a form to " +
  "confirm, and tests the connection when the host or folder changes. It cannot change the production or auto mark: " +
  "the user does that with the machines command. A new host never keeps auto.";

const parameters = obj({
  machine: str({ description: "Name of the saved machine" }),
  host: opt(str({ description: "A Host of the ssh config, user@host, or user@host:port" })),
  name: opt(str({ description: "A new short name. Empty to use the host" })),
  folder: opt(str({ description: "A new start folder. Empty for the home folder" })),
});

const CHANGE = "Change it";

const CHOICES = [
  { label: CHANGE, explanation: "" },
  { label: "Don't change it", explanation: "" },
];

const NOBODY =
  "Nobody can confirm here: this run has no terminal to ask on. No machine was changed. Do not try again. " +
  "Tell the user to change it in a chat or with the machines command.";

const DECLINED = "The user did not agree, so the machine was not changed. Do not ask again.";

const PLANNED = "slash.machine-edit";

type Changes = { host?: string; name?: string; folder?: string };

type Plan = { was: Machine; next: Machine };

function edited(was: Machine, { host, name, folder }: Changes): Machine {
  const next = { ...was, ...(host ? { host } : {}), ...(name ? { name } : {}), ...(folder ? { folder } : {}) };
  if (name === "") delete next.name;
  if (folder === "") delete next.folder;
  if (next.host !== was.host) delete next.auto;
  return next;
}

const arrow = (was: string, next: string) => (was === next ? was : `${was} -> ${next}`);

const isRenamed = ({ was, next }: Plan) => machineName(was) !== machineName(next);

const isMoved = ({ was, next }: Plan) => was.host !== next.host;

const isSameAsBefore = ({ was, next }: Plan) =>
  !isRenamed({ was, next }) && !isMoved({ was, next }) && was.folder === next.folder;

function markRow({ was, next }: Plan) {
  const mark = arrow(MARK_WORDS[productionMark(was)], MARK_WORDS[productionMark(next)]);
  return was.auto && !next.auto ? `${mark} (a new host is not trusted for auto)` : mark;
}

const isWeaker = (plan: Plan) => !!plan.was.production && (isMoved(plan) || isRenamed(plan));

async function othersLosing(plan: Plan, saved: readonly Machine[]) {
  if (!isWeaker(plan)) return undefined;
  const after = saved.map((one) => (Bun.deepEquals(one, plan.was) ? plan.next : one));
  return losingProtection(plan.was, saved, after);
}

function editingForm(plan: Plan, others: string | undefined) {
  const { was, next } = plan;
  return formOf({
    question: "Change this machine?",
    production: was.production,
    choices: CHOICES,
    rows: [
      { label: "Host", value: arrow(was.host, next.host) },
      { label: "Name", value: arrow(machineName(was), machineName(next)) },
      { label: "Folder", value: arrow(shownFolder(was.folder), shownFolder(next.folder)) },
      { label: "Mark", value: markRow(plan) },
      ...(isWeaker(plan) ? [{ label: "Warning", value: WEAKENS }] : []),
      ...(others ? [{ label: "Also", value: others }] : []),
    ],
  });
}

export function editMachineTool({ desk, person, store, machines, isOffered }: Managing) {
  async function plan(name: string, changes: Changes): Promise<Plan> {
    const was = await machines.named(name);
    return { was, next: edited(was, changes) };
  }

  async function saved(planned: Plan, api: ToolExecutionApi, context: Context) {
    const { was, next } = planned;
    if (isMoved(planned) || was.folder !== next.folder) await testConnection(next, context.abortSignal);
    try {
      await store.replace(was, next);
    } catch (error) {
      if (!(error instanceof Stale)) throw error;
      const isSaved = (await store.list()).some((one) => Bun.deepEquals(one, next));
      if (!isSaved) return answered(changed(was, error.now));
    }
    const name = machineName(next);
    const current = await currentMachine(api, api.conversationId, context);
    const isCurrent = current?.name === machineName(was) && (isMoved(planned) || isRenamed(planned));
    const after = isCurrent ? " It was the current machine: call change_machine before a call without machine." : "";
    const usable = isOffered ? ` Use the name ${name}.` : "";
    return answered(`Changed the machine ${name} (${next.host}).${usable}${after}`, titled(name, next.host));
  }

  return defineTool({
    name: EDIT_MACHINE_TOOL,
    description: DESCRIPTION,
    parameters,
    replay: "safe",
    async execute({ machine, ...changes }, api, context) {
      const kept = await api.memo<Plan>(PLANNED, context);
      const planned = kept ?? (await plan(machine, changes));
      if (!kept && isSameAsBefore(planned)) return answered("Nothing would change, so nothing was asked or saved.");
      const decision = await agreement({
        desk,
        person,
        api,
        context,
        nobody: NOBODY,
        yes: CHANGE,
        declined: DECLINED,
        unchanged: "The machine was not changed.",
        async form() {
          checkedMachine(planned.next);
          if (isRenamed(planned)) refuseTaken(await store.list(), machineName(planned.next));
          const others = await othersLosing(planned, await store.list());
          await api.memo<Plan>(PLANNED, planned, context);
          return editingForm(planned, others);
        },
      });
      return decision.kind === "agreed" ? saved(planned, api, context) : decision.result;
    },
  });
}
