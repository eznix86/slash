import { isIP } from "node:net";
import { addressOf, bareHost, publicAddresses } from "~/agent/web/destination.ts";
import { type Address, type Network, USER_AGENT } from "~/agent/web/network.ts";
import { unreachable, type Web } from "~/agent/web/request.ts";
import { unlessAborted } from "~/support/unless-aborted.ts";

const MOST_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const ACCEPT = "text/html, text/markdown, text/plain, application/json, */*;q=0.5";

export async function visit(start: string, { network, refusal }: Omit<Web, "clock">, signal: AbortSignal) {
  let url = addressOf(start);
  for (let redirects = 0; ; redirects++) {
    const refused = await refusal?.(bareHost(url));
    if (refused !== undefined) throw new Error(refused);
    const response = await connect(url, await publicAddresses(url, network, signal), network, signal);
    const location = response.headers.get("location");
    if (!REDIRECTS.has(response.status) || location === null) return { url, response };
    await response.body?.cancel();
    if (redirects === MOST_REDIRECTS) throw new Error(`The page has more than ${MOST_REDIRECTS} redirects`);
    url = redirected(location, url);
  }
}

function redirected(location: string, from: URL) {
  try {
    return addressOf(location, from);
  } catch (error) {
    throw new Error(
      "The page redirects to an address that is not read. Only http and https addresses without a user name or " +
        "password are.",
      { cause: error },
    );
  }
}

async function connect(url: URL, addresses: Address[], network: Network, signal: AbortSignal) {
  let failure: unknown;
  for (const address of addresses) {
    try {
      return await unlessAborted(network.fetch(...pinned(url, address, signal)), signal);
    } catch (error) {
      signal.throwIfAborted();
      failure = error;
    }
  }
  return unreachable(bareHost(url), signal)(failure);
}

function pinned(url: URL, { address, family }: Address, signal: AbortSignal): [string, BunFetchRequestInit] {
  const at = new URL(url);
  at.hostname = family === 6 ? `[${address}]` : address;
  const name = bareHost(url);
  const init: BunFetchRequestInit = {
    headers: { accept: ACCEPT, host: url.host, "user-agent": USER_AGENT },
    redirect: "manual",
    proxy: false,
    signal,
  };
  if (url.protocol === "https:" && !isIP(name)) init.tls = { serverName: name };
  return [at.href, init];
}
