import { appendFile, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";

function freePort() {
  const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const { port } = server;
  server.stop(true);
  return port;
}

function key(path: string) {
  const made = Bun.spawnSync(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", path]);
  if (made.exitCode !== 0) throw new Error(made.stderr.toString());
}

export async function startSshd() {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "sshd-")));
  const file = (name: string) => join(folder, name);
  for (const name of ["host_key", "client_key", "other_key"]) key(file(name));
  await writeFile(file("authorized_keys"), await readFile(file("client_key.pub")), { mode: 0o600 });
  const port = freePort();
  const stuckPort = freePort();
  const server = [
    `Port ${port}`,
    `Port ${stuckPort}`,
    "ListenAddress 127.0.0.1",
    `HostKey ${file("host_key")}`,
    `PidFile ${file("sshd.pid")}`,
    `AuthorizedKeysFile ${file("authorized_keys")}`,
    "StrictModes no",
    "UsePAM no",
    "PasswordAuthentication no",
    "KbdInteractiveAuthentication no",
    "MaxStartups 100",
    `Match LocalPort ${stuckPort}`,
    "  ForceCommand sleep 5",
  ];
  await writeFile(file("sshd_config"), `${server.join("\n")}\n`);
  const hostKey = (await readFile(file("host_key.pub"), "utf8")).split(" ").slice(0, 2).join(" ");
  await writeFile(file("known_hosts"), `[127.0.0.1]:${port} ${hostKey}\n[127.0.0.1]:${stuckPort} ${hostKey}\n`);
  const host = (name: string, identity: string, knownHosts: string, on = port) =>
    [
      `Host ${name}`,
      "  HostName 127.0.0.1",
      `  Port ${on}`,
      `  User ${userInfo().username}`,
      `  IdentityFile ${file(identity)}`,
      "  IdentitiesOnly yes",
      "  IdentityAgent none",
      `  UserKnownHostsFile ${file(knownHosts)}`,
      "  GlobalKnownHostsFile /dev/null",
    ].join("\n");
  const config = file("ssh_config");
  await writeFile(
    config,
    [
      host("alpha", "client_key", "known_hosts"),
      host("beta", "client_key", "known_hosts"),
      host("stranger", "client_key", "empty_hosts"),
      host("shut", "other_key", "known_hosts"),
      host("stuck", "client_key", "known_hosts", stuckPort),
      host("127.0.0.1", "client_key", "known_hosts", 1),
    ].join("\n"),
  );
  await appendFile(file("empty_hosts"), "");
  const child = Bun.spawn(["/usr/sbin/sshd", "-D", "-f", file("sshd_config"), "-E", file("sshd.log")], {
    stdout: "ignore",
    stderr: "pipe",
  });
  for (let attempt = 0; ; attempt++) {
    try {
      (await Bun.connect({ hostname: "127.0.0.1", port, socket: { data() {} } })).end();
      break;
    } catch (error) {
      if (attempt > 200 || child.exitCode !== null) throw error;
      await Bun.sleep(25);
    }
  }
  return {
    folder,
    config,
    port,
    async stop() {
      child.kill("SIGKILL");
      await child.exited;
      await rm(folder, { recursive: true, force: true });
    },
  };
}
