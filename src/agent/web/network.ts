import { lookup } from "node:dns/promises";
import { networkInterfaces } from "node:os";

export type Address = { address: string; family: 4 | 6 };

export type Network = {
  own: () => string[];
  resolve: (host: string) => Promise<Address[]>;
  fetch: (url: string, init: BunFetchRequestInit) => Promise<Response>;
};

export const systemNetwork: Network = {
  own: () =>
    Object.values(networkInterfaces())
      .flatMap((entries) => entries ?? [])
      .map(({ address, cidr, family }) => cidr ?? `${address}/${family === "IPv4" ? 32 : 128}`),
  resolve: async (host) => (await lookup(host, { all: true })) as Address[],
  fetch: (url, init) => fetch(url, init),
};

export const USER_AGENT = "slash";
