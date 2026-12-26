import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage, ToolCall } from "@earendil-works/pi-ai";
import { GenerationTask, hook, type HookApi, ToolTask } from "@earendil-works/pi-durable";
import {
  type Current,
  currentMachine,
  hereHint,
  isLocalSaved,
  renameLocal,
  type TurnPlace,
} from "~/agent/machines/current.ts";
import type { Machines } from "~/agent/machines/open-machines.ts";
import { distinct, noticedPlaces } from "~/agent/machines/turn-places.ts";
import { ASKED_FOR } from "~/agent/questions/on-machine.ts";
import { AGENT_TOOL } from "~/console/components/agent-progress.ts";
import { CHANGE_MACHINE_TOOL } from "~/console/components/tool-words.ts";
import { LOCAL, type Machine, machineName } from "~/machines/store.ts";

type Addressed =
  | { kind: "here" }
  | { kind: "current"; machine: Current }
  | { kind: "named" }
  | { kind: "held" }
  | { kind: "mixed"; places: TurnPlace[] }
  | { kind: "unreadable" };

type Call = ToolCall & { addressed?: Addressed };

const ON_CURRENT = ["bash", "read", "write", "edit", "find", "grep", AGENT_TOOL];

const PINNED = "slash.current-machine";

export const pinnedMachine = (api: Pick<HookApi, "memo">, context: Context) => api.memo<Current>(PINNED, context);

const isAbsent = (machine: unknown) => machine === undefined || machine === null || machine === "";

const held = (saved: readonly Machine[]) =>
  "change_machine was called earlier in the same message, so this call did not run. Make it again now that " +
  `change_machine has answered, or name the machine (${hereHint(saved)}).`;

function mixed(places: TurnPlace[], saved: readonly Machine[], tool: string) {
  const here = isLocalSaved(saved) ? "this computer" : `"${LOCAL}" (this computer)`;
  const listed = places.map((place) => (place ? `"${place.name}" (${place.host})` : here)).join(", ");
  const next =
    tool === AGENT_TOOL
      ? "A subagent takes no machine: do this part with your own calls and name the machine in each."
      : "Make it again and name the machine in the call.";
  return `This turn has more than one place: ${listed}. So it did not run. ${next}`;
}

const UNREADABLE =
  "The current machine of this conversation cannot be read, so it did not run. Name the machine, or call " +
  "change_machine.";

const UNSETTLED = "The machine of this call is not settled, so it did not run. Make the call again.";

const gone = (name: string, how: string) =>
  `"${name}" is the current machine, and ${how}, so it did not run. Call change_machine to choose a machine, or ` +
  "call it without machine to go back to this computer. Tell the user.";

type Reading = { places: () => Promise<TurnPlace[]>; machines: Machines; isOffered: boolean };

async function read({ places, machines }: Reading) {
  const isLocal = await machines.latest().then(isLocalSaved, () => true);
  try {
    return { isLocal, found: await places() };
  } catch {
    return { isLocal, found: undefined };
  }
}

function decided(found: TurnPlace[] | undefined): Addressed {
  if (!found) return { kind: "unreadable" };
  const places = distinct(found);
  if (places.length > 1) return { kind: "mixed", places };
  const [machine] = places;
  return machine ? { kind: "current", machine } : { kind: "here" };
}

export async function addressCalls({ content }: AssistantMessage, reading: Reading) {
  const calls = content.filter((block): block is Call => block.type === "toolCall");
  if (calls.length === 0) return;
  const { isLocal, found } = await read(reading);
  let isSwitching = false;
  for (const call of calls) {
    delete call.addressed;
    isSwitching ||= call.name === CHANGE_MACHINE_TOOL;
    if (!ON_CURRENT.includes(call.name)) continue;
    if (call.name === AGENT_TOOL) {
      call.addressed = isSwitching ? { kind: "held" } : decided(found);
      continue;
    }
    const { machine: named, ...unnamed } = call.arguments;
    const isHere = named === LOCAL && !isLocal;
    if (isHere || isAbsent(named)) call.arguments = unnamed;
    if (isHere) call.addressed = { kind: "here" };
    else if (!isAbsent(named)) call.addressed = { kind: "named" };
    else call.addressed = isSwitching ? { kind: "held" } : decided(found);
    if (call.addressed.kind === "current" && reading.isOffered) {
      call.arguments = { ...unnamed, machine: call.addressed.machine.name };
    }
  }
}

type Admitting = { machines: Machines; isOffered: boolean; api: HookApi; context: Context };

async function goneFrom(call: Call, pinned: Current, { machines, isOffered, api, context }: Admitting) {
  const now = (await machines.latest()).find((one) => machineName(one) === pinned.name);
  if (!now) return gone(pinned.name, "it was removed or renamed");
  if (now.host !== pinned.host) return gone(pinned.name, `its host changed from ${pinned.host} to ${now.host}`);
  const isNamed = call.name === AGENT_TOOL || (isOffered && call.arguments.machine === pinned.name);
  if (!isNamed) return gone(pinned.name, "these tools cannot use it yet");
  await api.memo<Machine>(ASKED_FOR, now, context);
  return undefined;
}

async function unmarked({ api, context }: Admitting) {
  try {
    return (await currentMachine(api, api.conversationId, context)) === undefined ? undefined : UNSETTLED;
  } catch {
    return UNREADABLE;
  }
}

async function refusal(call: Call, admitting: Admitting): Promise<string | undefined> {
  const { machines, api, context } = admitting;
  const { addressed, arguments: args } = call;
  if (args.machine === LOCAL && isLocalSaved(await machines.latest())) return renameLocal();
  switch (addressed?.kind) {
    case undefined:
      return unmarked(admitting);
    case "here":
      return args.machine === undefined ? undefined : UNSETTLED;
    case "named":
      return isAbsent(args.machine) ? UNSETTLED : undefined;
    case "held":
      return held(await machines.latest());
    case "mixed":
      return mixed(addressed.places, await machines.latest(), call.name);
    case "unreadable":
      return UNREADABLE;
    case "current":
      return goneFrom(call, await api.memo<Current>(PINNED, addressed.machine, context), admitting);
    default:
      return addressed satisfies never;
  }
}

export function addressingHooks(machines: Machines, isOffered: boolean) {
  return [
    hook(GenerationTask, {
      afterResponse: (message, api, context) =>
        addressCalls(message, {
          places: async () => [
            (await currentMachine(api, api.conversationId, context)) ?? null,
            ...(await noticedPlaces(api, context)),
          ],
          machines,
          isOffered,
        }),
    }),
    hook(ToolTask, {
      beforeTool: async (call: Call, api, context) => {
        if (!ON_CURRENT.includes(call.name)) return undefined;
        const block = await refusal(call, { machines, isOffered, api, context });
        return block === undefined ? undefined : { block };
      },
    }),
  ];
}
