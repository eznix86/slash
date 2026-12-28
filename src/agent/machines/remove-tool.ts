import type { Context } from "@earendil-works/chord/context";
import { defineTool, type ToolExecutionApi } from "@earendil-works/pi-durable";
import { obj, str } from "@earendil-works/pi-schema";
import { agreement, answered, formOf, machineRows, type Managing, titled, WEAKENS } from "~/agent/machines/form.ts";
import { changed } from "~/agent/questions/on-machine.ts";
import { REMOVE_MACHINE_TOOL } from "~/console/components/tool-words.ts";
import { losingProtection } from "~/machines/production.ts";
import { type Machine, machineName, Stale } from "~/machines/store.ts";

const DESCRIPTION =
  "Remove a saved machine from the list. Use it when the user asks to remove or forget a machine. It shows the " +
  "user a form to confirm. Nothing on the machine itself changes.";

const parameters = obj({ machine: str({ description: "Name of the saved machine" }) });

const REMOVE = "Remove it";

const CHOICES = [
  { label: REMOVE, explanation: "" },
  { label: "Don't remove it", explanation: "" },
];

const NOBODY =
  "Nobody can confirm here: this run has no terminal to ask on. No machine was removed. Do not try again. " +
  "Tell the user to remove it in a chat or with the machines command.";

const DECLINED = "The user did not agree, so the machine was not removed. Do not ask again.";

const ASKED = "slash.machine-removal";

const REMOVING = "slash.machine-removing";

const removingForm = (machine: Machine, others: string | undefined) =>
  formOf({
    question: "Remove this machine?",
    production: machine.production,
    choices: CHOICES,
    rows: [
      ...machineRows(machine),
      ...(machine.production ? [{ label: "Warning", value: WEAKENS }] : []),
      ...(others ? [{ label: "Also", value: others }] : []),
    ],
  });

export function removeMachineTool({ desk, person, store, machines }: Managing) {
  async function removed(was: Machine, api: ToolExecutionApi, context: Context) {
    const wasTried = await api.memo<boolean>(REMOVING, context);
    await api.memo<boolean>(REMOVING, true, context);
    try {
      await store.removeUnchanged(was);
    } catch (error) {
      if (!(error instanceof Stale)) throw error;
      if (!wasTried || error.now) return answered(changed(was, error.now));
    }
    const name = machineName(was);
    return answered(`Removed the machine ${name} (${was.host}).`, titled(name, was.host));
  }

  return defineTool({
    name: REMOVE_MACHINE_TOOL,
    description: DESCRIPTION,
    parameters,
    replay: "safe",
    async execute({ machine }, api, context) {
      const was = (await api.memo<Machine>(ASKED, context)) ?? (await machines.named(machine));
      const decision = await agreement({
        desk,
        person,
        api,
        context,
        nobody: NOBODY,
        yes: REMOVE,
        declined: DECLINED,
        unchanged: "The machine was not removed.",
        async form() {
          const saved = await store.list();
          const others = was.production
            ? await losingProtection(
                was,
                saved,
                saved.filter((one) => !Bun.deepEquals(one, was)),
              )
            : undefined;
          await api.memo<Machine>(ASKED, was, context);
          return removingForm(was, others);
        },
      });
      return decision.kind === "agreed" ? removed(was, api, context) : decision.result;
    },
  });
}
