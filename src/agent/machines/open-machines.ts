import type { Context } from "@earendil-works/chord/context";
import { hereHint } from "~/agent/machines/current.ts";
import { changed } from "~/agent/questions/on-machine.ts";
import type { Home } from "~/config/home.ts";
import { openConnections } from "~/machines/connections.ts";
import { RemoteExecutionEnv } from "~/agent/machines/remote-env.ts";
import { type Machine, machineName, openMachineStore } from "~/machines/store.ts";

type Running = { endsLeftovers?: boolean; expected?: Machine };

type Options = { latest?: () => Promise<readonly Machine[]>; warn?: (message: string) => void };

export function machinesFrom(saved: readonly Machine[], { latest = async () => saved, warn = () => {} }: Options = {}) {
  const connections = openConnections();
  const envs = new Map<string, RemoteExecutionEnv>();

  async function named(name: string) {
    const current = await latest();
    const machine = current.find((one) => machineName(one) === name);
    if (machine) return machine;
    const names = current.map(machineName).join(", ") || "none";
    throw new Error(
      `There is no machine "${name}". Machines: ${names}. To work on this computer, ${hereHint(current)}.`,
    );
  }

  async function unchanged(name: string, expected: Machine | undefined) {
    if (!expected) return named(name);
    const now = (await latest()).find((one) => machineName(one) === name);
    if (now && Bun.deepEquals(now, expected)) return now;
    throw new Error(changed(expected, now, "the call was starting"));
  }

  return {
    saved,
    latest,
    named,
    async env(name: string, context: Context, { endsLeftovers = false, expected }: Running = {}) {
      const machine = await unchanged(name, expected);
      const key = `${endsLeftovers} ${JSON.stringify(machine)}`;
      using lease = await connections.lease({ host: machine.host, name }, context.abortSignal);
      await unchanged(name, expected);
      const env =
        envs.get(key) ?? new RemoteExecutionEnv(machine, { connections, home: lease.home, endsLeftovers, warn });
      envs.set(key, env);
      return env;
    },
    close() {
      for (const env of envs.values()) void env.cleanup();
      envs.clear();
      connections.close();
    },
  };
}

export async function openMachines(home: Home, warn: (message: string) => void) {
  const { list } = openMachineStore(home);
  return machinesFrom(await list(), { latest: list, warn });
}

export type Machines = ReturnType<typeof machinesFrom>;
