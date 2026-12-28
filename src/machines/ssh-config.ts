import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { Unreachable } from "~/machines/unreachable.ts";
import { readIfPresent } from "~/support/files.ts";

const DEEPEST = 8;

const MISSING =
  "slash uses ssh to reach other computers, and it is not installed here. Install it, then try again " +
  "(Debian and Ubuntu: apt install openssh-client, Alpine: apk add openssh-client).";

export function sshProgram() {
  if (Bun.which("ssh") === null) throw new Unreachable(MISSING);
  return "ssh";
}

export const ownConfigFile = () => process.env.SLASH_SSH_CONFIG || undefined;

const WITH_PORT = /^(?:[^@]*@)?(?:[^:[\]]+|\[[^\]]+\]):\d+$/;

export const sshTarget = (host: string) => (WITH_PORT.test(host) ? `ssh://${host}` : host);

export async function serverOf(target: string) {
  const config = ownConfigFile();
  const command = [sshProgram(), ...(config === undefined ? [] : ["-F", config]), "-G", "--", sshTarget(target)];
  const child = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  const [, host] = /^hostname (.*)$/m.exec(output) ?? [];
  const [, port] = /^port (\d+)$/m.exec(output) ?? [];
  return code === 0 && host !== undefined ? { host: host.toLowerCase(), port } : undefined;
}

export async function hostsInSshConfig(file = ownConfigFile() ?? join(homedir(), ".ssh", "config")) {
  const hosts = new Set<string>();
  await readHosts(file, { folder: dirname(file), hosts, depth: 0 });
  return [...hosts];
}

type Reading = { folder: string; hosts: Set<string>; depth: number };

async function readHosts(file: string, reading: Reading) {
  const text = await readIfPresent(file).catch(() => undefined);
  for (const line of text?.split("\n") ?? []) {
    const [, keyword = "", rest = ""] = /^\s*([A-Za-z]+)(?:\s*=\s*|\s+)(.*?)\s*$/.exec(line) ?? [];
    const words = [...rest.matchAll(/"([^"]*)"|(#.*)|([^\s"]+)/g)].flatMap(([, quoted, comment, bare]) =>
      comment === undefined ? [quoted ?? bare!] : [],
    );
    if (keyword.toLowerCase() === "host") {
      for (const word of words.filter((word) => !/^[!-]|[*?]/.test(word))) reading.hosts.add(word);
    }
    if (keyword.toLowerCase() === "include" && reading.depth < DEEPEST) await include(words, reading);
  }
}

async function include(patterns: string[], reading: Reading) {
  for (const pattern of patterns) {
    const expanded = pattern.replace(/^~(?=\/)/, homedir());
    const path = isAbsolute(expanded) ? expanded : join(reading.folder, expanded);
    const matched = await Array.fromAsync(new Bun.Glob(path.slice(1)).scan({ cwd: "/", absolute: true, dot: true }))
      .then((files) => files.sort())
      .catch(() => []);
    for (const file of matched) await readHosts(file, { ...reading, depth: reading.depth + 1 });
  }
}
