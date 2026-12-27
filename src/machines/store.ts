import { readStoredJson } from "~/config/stored-json.ts";
import type { Home } from "~/config/home.ts";
import { replaceFile } from "~/support/files.ts";
import { isRecord } from "~/support/guards.ts";
import { waitForLock } from "~/support/lock.ts";

export type Machine = { host: string; name?: string; folder?: string; production?: boolean; auto?: boolean };

export type ProductionMark = "normal" | "production" | "auto";

export function productionMark({ production, auto }: Machine): ProductionMark {
  if (!production) return "normal";
  return auto ? "auto" : "production";
}

export const MARKED_AS = {
  normal: {},
  production: { production: true },
  auto: { production: true, auto: true },
} satisfies Record<ProductionMark, Partial<Machine>>;

export const machineName = ({ host, name }: Machine) => name ?? host;

const HOST = /^(?!-)(?:[^\s@'"`$;&|<>\\]+@)?(?!-)[A-Za-z0-9._:%[\]-]+$/;
const LONGEST_PART = 255;
const NAME = /^(?!-)[A-Za-z0-9._@-]+$/;

export const LOCAL = "local";

export function checkedMachine(machine: Machine): Machine {
  if (!HOST.test(machine.host)) throw new Error(`Not a host name, user@host or user@host:port: ${machine.host}`);
  if (machine.name !== undefined && !NAME.test(machine.name)) {
    throw new Error(`A name has only letters, digits and . _ - @: ${machine.name}`);
  }
  const { host, name = "", folder = "" } = machine;
  if ([host, name, folder].some((part) => part.length > LONGEST_PART)) {
    throw new Error(`A host, a name and a folder have at most ${LONGEST_PART} characters`);
  }
  if (/\p{C}/u.test(host + folder)) throw new Error("A host and a folder have no control characters");
  if (machineName(machine) === LOCAL) throw new Error(`The name ${LOCAL} is reserved. Choose another name`);
  return machine;
}

export class NoMachine extends Error {}

export class Stale extends Error {
  constructor(readonly now: Machine | undefined) {
    super("The machine was changed or removed");
  }
}

function unchangedAt(machines: Machine[], was: Machine) {
  const at = machines.findIndex((one) => Bun.deepEquals(one, was));
  if (at < 0) throw new Stale(machines.find((one) => machineName(one) === machineName(was)));
  return at;
}

export function refuseTaken(machines: readonly Machine[], name: string) {
  if (machines.some((one) => machineName(one) === name)) throw new Error(`There is already a machine ${name}`);
}

function isMachine(value: unknown): value is Machine {
  if (!isRecord(value) || typeof value.host !== "string" || !HOST.test(value.host)) return false;
  const { name, folder, production, auto } = value;
  const isName = name === undefined || (typeof name === "string" && NAME.test(name));
  const isFolder = folder === undefined || typeof folder === "string";
  const isFlag = (flag: unknown) => flag === undefined || typeof flag === "boolean";
  return isName && isFolder && isFlag(production) && isFlag(auto);
}

type Stored = { machines: Machine[] };

const isStored = (value: unknown): value is Stored =>
  isRecord(value) && Array.isArray(value.machines) && value.machines.every(isMachine);

export function openMachineStore({ machinesFile, machinesLockFile }: Home) {
  const list = async () =>
    (await readStoredJson(machinesFile, { isValid: isStored, remedy: "Fix it or delete it." }))?.machines ?? [];

  async function change(changed: (machines: Machine[]) => Machine[]) {
    using _lock = await waitForLock(machinesLockFile);
    const machines = changed(await list());
    await replaceFile(machinesFile, `${JSON.stringify({ machines } satisfies Stored, null, 2)}\n`, { mode: 0o600 });
  }

  return {
    list,
    add(machine: Machine) {
      const added = checkedMachine(machine);
      return change((machines) => {
        refuseTaken(machines, machineName(added));
        return [...machines, added];
      });
    },
    replace(was: Machine, next: Machine) {
      const replacing = checkedMachine(next);
      return change((machines) => {
        const at = unchangedAt(machines, was);
        refuseTaken(machines.toSpliced(at, 1), machineName(replacing));
        return machines.with(at, replacing);
      });
    },
    removeUnchanged(was: Machine) {
      return change((machines) => machines.toSpliced(unchangedAt(machines, was), 1));
    },
    remove(name: string) {
      return change((machines) => {
        const kept = machines.filter((one) => machineName(one) !== name);
        if (kept.length === machines.length) throw new NoMachine(`There is no machine ${name}`);
        return kept;
      });
    },
    mark(name: string, mark: ProductionMark) {
      return change((machines) =>
        machines.map((one) => {
          if (machineName(one) !== name) return one;
          const { production: _production, auto: _auto, ...rest } = one;
          return { ...rest, ...MARKED_AS[mark] };
        }),
      );
    },
  };
}

export type MachineStore = ReturnType<typeof openMachineStore>;
