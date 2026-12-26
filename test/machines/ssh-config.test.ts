import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hostsInSshConfig, sshTarget } from "~/machines/ssh-config.ts";

test("host names come from the config and what it includes, patterns left out", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sshconf-"));
  await mkdir(join(folder, "conf.d"));
  await writeFile(join(folder, "conf.d/a"), "Host inner web1\n  User x\n");
  await writeFile(join(folder, "conf.d/b"), 'host="quoted"\nHost *.lan !bad ?x # note\n');
  await writeFile(join(folder, "config"), "Include conf.d/*\nHost *\n  User y\n  HostName z\nHost web1 web2 # old\n");
  expect(await hostsInSshConfig(join(folder, "config"))).toEqual(["inner", "web1", "quoted", "web2"]);
  expect(await hostsInSshConfig(join(folder, "none"))).toEqual([]);
  await rm(folder, { recursive: true });
});

test.each([
  ["web1", "web1"],
  ["deploy@web1.example.com", "deploy@web1.example.com"],
  ["deploy@web1.example.com:2222", "ssh://deploy@web1.example.com:2222"],
  ["[2001:db8::1]:2222", "ssh://[2001:db8::1]:2222"],
  ["2001:db8::1", "2001:db8::1"],
])("ssh gets %s as %s", (host, target) => {
  expect(sshTarget(host)).toBe(target);
});
