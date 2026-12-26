import { defineTool } from "@earendil-works/pi-durable";
import { obj, opt, str } from "@earendil-works/pi-schema";
import { answered, confirmation, formOf, type Managing, shownFolder, titled } from "~/agent/machines/form.ts";
import { ADD_MACHINE_TOOL } from "~/console/components/tool-words.ts";
import { testConnection } from "~/machines/connections.ts";
import {
  checkedMachine,
  type Machine,
  machineName,
  MARKED_AS,
  type ProductionMark,
  refuseTaken,
} from "~/machines/store.ts";
import type { Choice } from "~/support/question.ts";

const DESCRIPTION =
  "Save a machine that is reached over SSH. Use it when the user asks to add or save a machine or server. It shows " +
  "the user a form to confirm, tests the connection and saves the machine. If the host is missing, ask the user " +
  "with ask_user or in your answer. Never invent one. Only SSH keys and ssh-agent work: never ask for a password " +
  "and never repeat one.";

const parameters = obj({
  host: str({ description: "A Host of the ssh config, user@host, or user@host:port" }),
  name: opt(str({ description: "A short name for the machine. Leave it out to use the host" })),
  folder: opt(str({ description: "The folder to start in there. Leave it out for the home folder" })),
});

const ADDING = [
  { label: "Add it", explanation: "a normal machine", mark: "normal" },
  { label: "Add it as production", explanation: "asks you before each command and change", mark: "production" },
  {
    label: "Add it as production, auto",
    explanation: "a small model checks commands, and asks when unsure",
    mark: "auto",
  },
] as const satisfies readonly (Choice & { mark: ProductionMark })[];

const CHOICES = [
  ...ADDING.map(({ label, explanation }) => ({ label, explanation })),
  { label: "Don't add it", explanation: "" },
];

const NOBODY =
  "Nobody can confirm here: this run has no terminal to ask on. No machine was saved. Do not try again. " +
  "Tell the user to add it in a chat or with the machines command.";

const DECLINED = "The user did not agree, so no machine was saved. Do not ask again.";

const addingForm = ({ host, name, folder }: Machine) =>
  formOf({
    question: "Add this machine?",
    choices: CHOICES,
    rows: [
      { label: "Host", value: host },
      { label: "Name", value: name ?? host },
      { label: "Folder", value: shownFolder(folder) },
    ],
  });

export function addMachineTool({ desk, person, store, isOffered }: Managing) {
  async function added(machine: Machine, signal: AbortSignal | undefined) {
    await testConnection(machine, signal);
    await store.add(machine);
    const { host, production } = machine;
    const name = machineName(machine);
    const marked = production ? " as a production machine" : "";
    const usable = isOffered
      ? `It works at once: give ${name} as the machine argument.`
      : "Your tools cannot use it yet. They can from the next message of the user, when no work runs in the " +
        "background. In a task that runs in the background, they can when the task starts again.";
    return answered(
      `The connection works. Added the machine ${name} (${host})${marked}. ${usable}`,
      titled(name, host),
    );
  }

  return defineTool({
    name: ADD_MACHINE_TOOL,
    description: DESCRIPTION,
    parameters,
    replay: "safe",
    async execute({ host, name, folder }, api, context) {
      const machine = checkedMachine({
        host,
        ...(name ? { name } : {}),
        ...(folder ? { folder } : {}),
      });
      const decision = await confirmation({
        desk,
        person,
        api,
        context,
        nobody: NOBODY,
        async form() {
          refuseTaken(await store.list(), machineName(machine));
          return addingForm(machine);
        },
      });
      switch (decision.kind) {
        case "waiting":
          return decision.park;
        case "chosen": {
          const adding = ADDING.find(({ label }) => label === decision.label);
          if (!adding) return answered(DECLINED);
          return added({ ...machine, ...MARKED_AS[adding.mark] }, context.abortSignal);
        }
        case "declined":
          return answered(DECLINED);
        case "corrected":
          return answered(`No machine was saved. The user wrote: ${decision.words}`);
        default:
          return decision satisfies never;
      }
    },
  });
}
