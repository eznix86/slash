import type { Context } from "@earendil-works/chord/context";
import { type ConversationId, defineDoc, type DocumentReader } from "@earendil-works/pi-durable";
import { COMMAND_NAME } from "~/config/name.ts";
import { LOCAL, type Machine, machineName } from "~/machines/store.ts";

export type Current = { name: string; host: string };

export type TurnPlace = Current | null;

export const CurrentMachineDoc = defineDoc<{ machine: Current | null }>({
  kind: "slash.current-machine",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ machine: null }),
  checkpointWhen: () => true,
});

export const isLocalSaved = (saved: readonly Machine[]) => saved.some((one) => machineName(one) === LOCAL);

export const hereHint = (saved: readonly Machine[]) =>
  isLocalSaved(saved)
    ? "change_machine without machine goes back to this computer"
    : `machine "${LOCAL}" is this computer`;

export const renameLocal = () =>
  `The saved machine "${LOCAL}" has a reserved name, so nothing ran there. Rename it with edit_machine, or remove ` +
  `it with ${COMMAND_NAME} machines, then call again.`;

export async function currentMachine(read: DocumentReader, id: ConversationId, context: Context) {
  return (await read.snapshot(CurrentMachineDoc, id, context))?.machine ?? undefined;
}
