import type { Context } from "@earendil-works/chord/context";
import { defineTool, type ToolExecutionApi } from "@earendil-works/pi-durable";
import { obj, opt, str } from "@earendil-works/pi-schema";
import {
  type Current,
  currentMachine,
  CurrentMachineDoc,
  hereHint,
  isLocalSaved,
  renameLocal,
} from "~/agent/machines/current.ts";
import { agreement, answered, formOf, machineRows, type Managing, titled } from "~/agent/machines/form.ts";
import { changed } from "~/agent/questions/on-machine.ts";
import { CHANGE_MACHINE_TOOL } from "~/console/components/tool-words.ts";
import { LOCAL, type Machine, machineName } from "~/machines/store.ts";

const DESCRIPTION =
  "Set the current machine of this conversation: bash, read, write, edit, find and grep then work there when a call " +
  "has no machine argument. Leave machine out to go back to this computer. Switching to a machine asks the user. " +
  "Call it alone: other calls in the same message do not run. It approves no command. Do not use ssh, scp or " +
  "rsync to run commands or change files on a saved machine: these tools already work there.";

const parameters = obj({
  machine: opt(str({ description: "Name of a saved machine. Leave it out to go back to this computer" })),
});

const SWITCH = "Switch to it";

const CHOICES = [
  { label: SWITCH, explanation: "commands and files go there until you switch back" },
  { label: "Don't switch", explanation: "" },
];

const NOBODY =
  "Nobody can confirm here: this run has no terminal to ask on. The current machine did not change. Do not try " +
  "again. Name the machine in each call instead.";

const DECLINED = "The user did not agree, so the current machine did not change. Do not ask again.";

const NOT_OFFERED =
  "Your tools cannot use a machine yet. They can from the next message of the user, when no work runs in the " +
  "background. The current machine did not change.";

const ASKED = "slash.machine-switch";

const switchingForm = (machine: Machine, from: Current | undefined) =>
  formOf({
    question: "Work on this machine?",
    production: machine.production,
    choices: CHOICES,
    rows: [...machineRows(machine), { label: "Now on", value: from?.name ?? "this computer" }],
  });

export function changeMachineTool({ desk, person, machines, isOffered }: Managing) {
  async function keep(machine: Current | null, api: ToolExecutionApi, context: Context) {
    await api.commit(async (tx) => {
      (await tx.doc(CurrentMachineDoc, api.conversationId)).machine = machine;
    }, context);
  }

  async function meansHere(name: string) {
    if (name !== LOCAL) return false;
    if (isLocalSaved(await machines.latest())) throw new Error(renameLocal());
    return true;
  }

  async function switched(was: Machine, api: ToolExecutionApi, context: Context) {
    const name = machineName(was);
    const now = (await machines.latest()).find((one) => machineName(one) === name);
    if (!now || !Bun.deepEquals(now, was)) return answered(changed(was, now));
    await keep({ name, host: was.host }, api, context);
    const here = hereHint(await machines.latest());
    return answered(
      `The current machine is now ${name}. Calls without machine work there, so give the plain command (df -h, not ` +
        `ssh ${name} df -h). To work on this computer, ${here}.`,
      titled(name),
    );
  }

  return defineTool({
    name: CHANGE_MACHINE_TOOL,
    description: DESCRIPTION,
    parameters,
    replay: "safe",
    async execute({ machine }, api, context) {
      if (!machine || (await meansHere(machine))) {
        await keep(null, api, context);
        return answered("The current machine is now this computer.", titled("this computer"));
      }
      if (!isOffered) return answered(NOT_OFFERED);
      const was = (await api.memo<Machine>(ASKED, context)) ?? (await machines.named(machine));
      const from = await currentMachine(api, api.conversationId, context);
      if (from?.name === machineName(was) && from.host === was.host) {
        return answered(`The current machine is already ${from.name}.`, titled(from.name));
      }
      const decision = await agreement({
        desk,
        person,
        api,
        context,
        nobody: NOBODY,
        yes: SWITCH,
        declined: DECLINED,
        unchanged: "The current machine did not change.",
        async form() {
          await api.memo<Machine>(ASKED, was, context);
          return switchingForm(was, from);
        },
      });
      return decision.kind === "agreed" ? switched(was, api, context) : decision.result;
    },
  });
}
