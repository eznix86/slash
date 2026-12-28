import type { Network } from "~/agent/web/network.ts";

export const SCRIPTS_AT = "https://scripts.example";

const PUBLIC_ADDRESS = "93.184.215.14";

export const scriptsNetwork = (served: string): Network => ({
  own: () => [],
  resolve: async (host) => [{ address: host === "intra.example" ? "10.0.0.4" : PUBLIC_ADDRESS, family: 4 }],
  fetch: (url, init) => {
    const { pathname, search } = new URL(url);
    return fetch(`${served}${pathname}${search}`, { redirect: "manual", signal: init.signal });
  },
});
