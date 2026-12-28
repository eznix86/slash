import type { App } from "~/app.ts";
import type { Action } from "~/commands/command-line/action.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { describeFailure, Interrupted } from "~/support/interrupt.ts";
import { testConnection } from "~/machines/connections.ts";
import { hostsInSshConfig } from "~/machines/ssh-config.ts";
import {
  checkedMachine,
  type Machine,
  type MachineStore,
  machineName,
  MARKED_AS,
  NoMachine,
  openMachineStore,
  type ProductionMark,
  productionMark,
} from "~/machines/store.ts";
import { messageOf } from "~/support/message-of.ts";

const ADD = "+add";
const TYPED = "+typed";

const SHOWN_MARK = {
  normal: undefined,
  production: "production",
  auto: "production auto",
} satisfies Record<ProductionMark, string | undefined>;

const MARKING = {
  normal: "Remove the production mark",
  production: "Mark as production",
  auto: "Mark as production auto",
} satisfies Record<ProductionMark, string>;

const MARKS = ["production", "auto", "normal"] as const satisfies readonly ProductionMark[];

async function closable<Answer>(asked: Promise<Answer>) {
  try {
    return await asked;
  } catch (error) {
    if (!(error instanceof Interrupted)) throw error;
    return undefined;
  }
}

export async function machinesCommand(app: App, { change }: Extract<Action, { kind: "machines" }>) {
  const store = openMachineStore(app.home);
  if (change?.verb === "add") {
    const machine = checkedMachine({ host: change.name });
    await testConnection(machine);
    await store.add(machine);
    return app.terminal.note(`Added ${change.name}`);
  }
  if (change?.verb === "remove") {
    await store.remove(change.name).catch((error: unknown) => {
      if (!(error instanceof NoMachine)) throw error;
      throw new Error(`${error.message}. See ${COMMAND_NAME} machines.`);
    });
    return app.terminal.note(`Removed ${change.name}`);
  }
  if (app.terminal.opensScreens) return void (await showMachines(app));
  const machines = await store.list();
  if (machines.length === 0) process.stdout.write("No machines saved\n");
  for (const machine of machines) {
    const mark = SHOWN_MARK[productionMark(machine)] ?? "";
    const columns = [machineName(machine), machine.host, machine.folder ?? "", mark];
    process.stdout.write(`${clean(columns.join("\t")).trimEnd()}\n`);
  }
  app.terminal.insteadOfList(`Use ${COMMAND_NAME} machines add <name> or remove <name>`);
}

export async function showMachines(app: App) {
  const { terminal } = app;
  const store = openMachineStore(app.home);
  const before = await store.list();
  using _keyboard = terminal.holdKeyboard();
  for (let at = ADD; ;) {
    let machines = await store.list();
    let removing: Promise<unknown> = Promise.resolve();
    const options = () => [
      ...machines.map((machine) => ({
        value: machineName(machine),
        label: machineName(machine),
        hint: [machine.host, machine.folder].filter(Boolean).join(" · "),
        keepsHint: true,
        tag: SHOWN_MARK[productionMark(machine)],
      })),
      { value: ADD, label: "Add a machine", cannotDelete: "not a machine" },
    ];
    const answer = await closable(
      terminal.chooseOrDelete("Machines", options(), at, (name) => {
        machines = machines.filter((machine) => machineName(machine) !== name);
        const note = `Removed ${name}`;
        const settled = removing
          .then(() => store.remove(name))
          .then(() => note, describeFailure)
          .then(async (outcome) => {
            machines = await store.list().catch(() => machines);
            return { options: options(), note: outcome };
          });
        removing = settled;
        return { options: options(), note, settled };
      }),
    );
    await removing;
    if (!answer || answer.kind === "emptied") break;
    at = answer.value;
    const machine = machines.find((one) => machineName(one) === at);
    if (machine) await closable(changeAsked(app, store, machine));
    else at = (await closable(addAsked(app, store))) ?? ADD;
  }
  return JSON.stringify(await store.list()) !== JSON.stringify(before);
}

async function addAsked({ terminal }: App, store: MachineStore) {
  const hosts = await hostsInSshConfig();
  const picked =
    hosts.length === 0
      ? TYPED
      : await terminal.choose("Add a machine", [
          { value: TYPED, label: "A new host, not in the ssh config" },
          ...hosts.map((host) => ({ value: host, label: host })),
        ]);
  const host = picked === TYPED ? await terminal.ask("Host", { placeholder: "user@host or user@host:2222" }) : picked;
  if (!host) return undefined;
  const name = await terminal.ask("Short name (enter for none)", { placeholder: host });
  const folder = await terminal.ask("Start folder (enter for the home folder)", { placeholder: "~" });
  const mark = await terminal.choose<ProductionMark>("Is it a production machine?", [
    { value: "normal", label: "No" },
    { value: "production", label: "Yes, ask me before each command, write and edit" },
    { value: "auto", label: "Yes, auto: a small model checks commands, and asks me when it is not sure" },
  ]);
  const machine = {
    host,
    ...(name ? { name } : {}),
    ...(folder ? { folder } : {}),
    ...MARKED_AS[mark ?? "normal"],
  };
  try {
    checkedMachine(machine);
    terminal.note(`Connecting to ${clean(host)}`);
    await testConnection(machine);
    await store.add(machine);
  } catch (error) {
    terminal.fail(messageOf(error));
    return undefined;
  }
  terminal.note(`Added ${clean(machineName(machine))}`);
  return machineName(machine);
}

async function changeAsked({ terminal }: App, store: MachineStore, machine: Machine) {
  const name = machineName(machine);
  const current = productionMark(machine);
  const action = await terminal.choose(clean(name), [
    ...MARKS.filter((mark) => mark !== current).map((mark) => ({ value: mark, label: MARKING[mark] })),
    { value: "test", label: "Test the connection" },
    { value: "back", label: "Back" },
  ]);
  const mark = MARKS.find((one) => one === action);
  if (mark) await store.mark(name, mark);
  if (action === "test") {
    try {
      await testConnection(machine);
      terminal.note(`${clean(name)} answers`);
    } catch (error) {
      terminal.fail(messageOf(error));
    }
  }
}
