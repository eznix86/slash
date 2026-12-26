import { BlockList, isIP } from "node:net";
import { isPublicAddress } from "~/agent/web/address.ts";
import type { Address, Network } from "~/agent/web/network.ts";
import { unreachable } from "~/agent/web/request.ts";
import { unlessAborted } from "~/support/unless-aborted.ts";

export const bareHost = (url: URL) => url.hostname.replace(/^\[|\]$|\.$/g, "");

export function addressOf(text: string, base?: URL) {
  const url = URL.parse(text, base?.href);
  if (!url) throw new Error(`${text} is not a full address, such as https://example.com/page`);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http and https pages can be read");
  if (url.username || url.password) throw new Error("An address with a user name or password is not read");
  url.hash = "";
  return url;
}

export async function publicAddresses(url: URL, network: Network, signal: AbortSignal): Promise<Address[]> {
  const host = bareHost(url);
  const family = isIP(host);
  const found = family
    ? [{ address: host, family: family as 4 | 6 }]
    : /(^|\.)localhost$/.test(host)
      ? []
      : await unlessAborted(network.resolve(host), signal).catch(unreachable(host, signal));
  const own = networksOf(network.own());
  const isAway = ({ address, family }: Address) => isPublicAddress(address) && !own.check(address, `ipv${family}`);
  if (found.length === 0 || !found.every(isAway)) {
    throw new Error(`${host} is not a public address, so it is not read`);
  }
  return found;
}

function networksOf(cidrs: string[]) {
  const networks = new BlockList();
  for (const cidr of cidrs) {
    const [address = "", prefix] = cidr.split("/");
    const type = isIP(address) === 6 ? "ipv6" : "ipv4";
    if (Number(prefix) > 0) networks.addSubnet(address, Number(prefix), type);
    else networks.addAddress(address, type);
  }
  return networks;
}
