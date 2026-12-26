import type { Address, Network } from "~/agent/web/network.ts";
import type { Clock } from "~/support/clock.ts";

export const PUBLIC = "93.184.215.14";

export type Sent = { url: string; init: BunFetchRequestInit };

export function fakeNetwork(
  answer: (sent: Sent) => Response | Promise<Response>,
  hosts: Record<string, string[]> = {},
  own: string[] = [],
) {
  const sent: Sent[] = [];
  const resolved: string[] = [];
  const network: Network = {
    own: () => own,
    async resolve(host) {
      resolved.push(host);
      return (hosts[host] ?? [PUBLIC]).map((address): Address => ({ address, family: address.includes(":") ? 6 : 4 }));
    },
    async fetch(url, init) {
      sent.push({ url, init });
      return answer({ url, init });
    },
  };
  return { network, sent, resolved };
}

export function quickClock() {
  const waited: number[] = [];
  const clock: Clock = {
    now: () => 0,
    zone: () => undefined,
    after(milliseconds, ring) {
      waited.push(milliseconds);
      if (milliseconds < 30_000) queueMicrotask(ring);
      return { [Symbol.dispose]() {} };
    },
  };
  return { clock, waited };
}

export const headerOf = ({ init }: Sent, name: string) => new Headers(init.headers).get(name);

export const html = (body: string) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
