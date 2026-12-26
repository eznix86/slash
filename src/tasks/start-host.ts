import { homeDirectory } from "~/config/home.ts";
import { messageOf } from "~/support/message-of.ts";
import { connectMessages } from "~/support/socket-messages.ts";
import { zoneAtStart } from "~/support/zone.ts";
import { PROTOCOL_VERSION } from "~/tasks/protocol.ts";
import { programForHosts, runningProgram } from "~/updates/programs.ts";
import { version } from "~root/package.json";

export const HOST_FLAG = "--background-host";

const LISTEN_WAIT_MS = 10_000;

export const ENDED_EARLY = "The background run ended before it started";

export class HostUnavailable extends Error {}

export async function startHost(socket: string, folder = process.cwd()) {
  const program = Bun.main.startsWith("/$bunfs/")
    ? [programForHosts(runningProgram, homeDirectory(), version)]
    : [process.execPath, Bun.main];
  const host = spawnHost([...program, HOST_FLAG, socket], folder);
  const deadline = performance.now() + LISTEN_WAIT_MS;
  for (;;) {
    try {
      return await connectMessages(socket, PROTOCOL_VERSION);
    } catch {
      if (host.exitCode !== null || host.signalCode !== null) {
        throw new HostUnavailable(ENDED_EARLY);
      }
      if (performance.now() > deadline) {
        host.kill();
        throw new HostUnavailable("The background run did not start in time");
      }
      await Bun.sleep(2);
    }
  }
}

function spawnHost(command: string[], cwd: string) {
  try {
    const host = Bun.spawn(command, {
      cwd,
      env: { ...process.env, ...zoneAtStart },
      stdio: ["ignore", "ignore", "ignore"],
      detached: true,
    });
    host.unref();
    return host;
  } catch (error) {
    throw new HostUnavailable(messageOf(error));
  }
}
