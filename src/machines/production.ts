import { lookup } from "node:dns/promises";
import { serverOf } from "~/machines/ssh-config.ts";
import { type Machine, machineName, productionMark } from "~/machines/store.ts";

const NOT_KNOWN = /[$`*?{}]/;
const ANSWER_WITHIN_MS = 1000;

export function addressBook(look: (host: string) => Promise<string[]>, withinMs: number) {
  const known = new Map<string, Promise<string[]>>();
  async function ask(host: string) {
    const silent = Promise.withResolvers<string[]>();
    const timer = setTimeout(() => silent.resolve([]), withinMs);
    try {
      return await Promise.race([look(host), silent.promise]);
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }
  return (host: string) => {
    const found = known.get(host) ?? ask(host);
    known.set(host, found);
    void found.then((addresses) => addresses.length === 0 && known.delete(host));
    return found;
  };
}

const addressesOf = addressBook(
  async (host) => (await lookup(host, { all: true })).map(({ address }) => address),
  ANSWER_WITHIN_MS,
);

type Server = NonNullable<Awaited<ReturnType<typeof serverOf>>>;

async function isSameServer(one: Server, other: Server) {
  if (one.port !== other.port) return false;
  if (one.host === other.host) return true;
  const [addresses, others] = await Promise.all([addressesOf(one.host), addressesOf(other.host)]);
  if (addresses.length === 0 || others.length === 0) return undefined;
  return addresses.some((address) => others.includes(address));
}

export type Reach = { kind: "production"; name: string } | { kind: "unknown" } | { kind: "elsewhere" };

function hostOf(target: string) {
  const [, fromAddress] = /^[a-z+]+:\/\/(?:[^@/]*@)?(\[[^\]]*\]|[^:/]*)/.exec(target) ?? [];
  return (fromAddress ?? target.replace(/^.*@/, "")).replace(/^\[(.*)\]$/, "$1");
}

export function productionReach(saved: readonly Machine[]) {
  const marked = saved.filter((machine) => machine.production);
  const servers = new Map<string, ReturnType<typeof serverOf>>();
  const server = (target: string) => {
    const found = servers.get(target) ?? serverOf(target);
    servers.set(target, found);
    return found;
  };
  const reached = (machine: Machine): Reach => ({ kind: "production", name: machineName(machine) });

  return async (target: string): Promise<Reach> => {
    if (marked.length === 0) return { kind: "elsewhere" };
    const host = hostOf(target);
    if (NOT_KNOWN.test(host)) return { kind: "unknown" };
    const named = marked.find((machine) => hostOf(machine.host) === host || machine.name === host);
    if (named) return reached(named);
    const there = await server(target);
    for (const machine of there ? marked : []) {
      const here = await server(machine.host);
      if (here && (await isSameServer(here, there!))) return reached(machine);
    }
    return { kind: "elsewhere" };
  };
}

export type ProductionReach = ReturnType<typeof productionReach>;

export const isProduction = async (machine: Machine, saved: readonly Machine[]) =>
  (await productionReach(saved)(machine.host)).kind === "production";

async function sharesServer(one: Machine, other: Machine) {
  const host = hostOf(one.host);
  if (hostOf(other.host) === host || other.name === host) return true;
  const [here, there] = await Promise.all([serverOf(one.host), serverOf(other.host)]);
  return here && there ? isSameServer(here, there) : undefined;
}

export async function losingProtection(was: Machine, saved: readonly Machine[], after: readonly Machine[]) {
  const names: string[] = [];
  let isUnsure = false;
  for (const one of saved) {
    if (Bun.deepEquals(one, was)) continue;
    if (productionMark(one) === "auto") {
      const isTrusted = async (list: readonly Machine[]) => (await autoTrust(one, list)).kind === "auto";
      if ((await isTrusted(after)) && !(await isTrusted(saved))) names.push(machineName(one));
      continue;
    }
    if (one.production || (await isProduction(one, after))) continue;
    if (await isProduction(one, saved)) names.push(machineName(one));
    else isUnsure ||= (await sharesServer(one, was)) === undefined;
  }
  const said = [
    ...(names.length > 0 ? [`${names.join(", ")} (same server) may stop asking too`] : []),
    ...(isUnsure ? ["other entries of this server may stop asking"] : []),
  ];
  return said.length > 0 ? said.join("; ") : undefined;
}

export type Trust = { kind: "auto" } | { kind: "asks" } | { kind: "unsure"; sameAs: string };

export async function autoTrust(machine: Machine, saved: readonly Machine[]): Promise<Trust> {
  if (productionMark(machine) !== "auto") return { kind: "asks" };
  const asking = saved.filter((one) => productionMark(one) === "production");
  const host = hostOf(machine.host);
  if (asking.some((one) => hostOf(one.host) === host || one.name === host)) return { kind: "asks" };
  let unsure: Trust | undefined;
  for (const one of asking) {
    const [here, there] = await Promise.all([serverOf(one.host), serverOf(machine.host)]);
    const isSame = here && there ? await isSameServer(here, there) : undefined;
    if (isSame) return { kind: "asks" };
    if (isSame === undefined) unsure ??= { kind: "unsure", sameAs: machineName(one) };
  }
  return unsure ?? { kind: "auto" };
}
