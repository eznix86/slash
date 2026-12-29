import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { hiddenFindings } from "~/agent/risk/hidden.ts";
import { judge } from "~/agent/risk/judge.ts";
import { isInProduction, productionFindings } from "~/agent/risk/machines.ts";
import type { Workspace } from "~/agent/risk/finding.ts";
import { addressBook, isProduction, productionReach } from "~/machines/production.ts";
import { found, lookBody } from "~/machines/scripts.ts";
import type { Machine } from "~/machines/store.ts";
import { notScratchOfAMachine } from "~test/support/not-scratch.ts";

let folder = "";
const before = process.env.SLASH_SSH_CONFIG;

beforeAll(async () => {
  folder = await realpath(await mkdtemp(join(notScratchOfAMachine(), "slash-there-")));
  await writeFile(join(folder, "kept"), "x");
  await mkdir(join(folder, "app/lib"), { recursive: true });
  await symlink("/etc", join(folder, "app/out"));
  await symlink(join(folder, "app/lib"), join(folder, "app/in"));
  const config = join(folder, "ssh_config");
  await writeFile(
    config,
    "Host shop shop-alias\n  HostName 203.0.113.7\nHost other\n  HostName 203.0.113.8\nHost back\n  HostName 203.0.113.7\n  Port 2222\nHost looped\n  HostName localhost\n",
  );
  process.env.SLASH_SSH_CONFIG = config;
});

afterAll(async () => {
  restoreEnv("SLASH_SSH_CONFIG", before);
  await rm(folder, { recursive: true, force: true });
});

const web1: Machine = { host: "deploy@shop", name: "web1", folder: "/srv/app" };

const folders = () => ({ cwd: folder, isGlobal: false, made: new Set([join(folder, "kept")]) });

const there = (name: string, args: Record<string, unknown>, machine = web1) =>
  judge({ name, arguments: args }, { ...folders(), machine });

const rulesThere = async (command: string) => (await there("bash", { command })).findings.map(({ rule }) => rule);

test.each([
  ["rm kept", "deletes"],
  [`rm ${"$"}PWD/kept`, "deletes"],
  ["echo x > kept", "outside"],
  ["touch /etc/motd", "outside"],
  ["cd /etc && sed -i s/a/b/ hosts", "outside"],
  ["cp a b", "outside"],
  ["git checkout notes.txt", "discards"],
  ["cd /srv && git reset --hard", "discards"],
  ["git push", "pushes"],
] as const)("on a machine, %s is asked", async (command, rule) => {
  expect(await rulesThere(command)).toContain(rule);
});

test.each(["ls -la", "cat /etc/hosts", "echo x > /tmp/scratch", "echo x >/dev/null 2>&1", "git status"])(
  "on a machine, %s is free",
  async (command) => {
    expect(await rulesThere(command)).toEqual([]);
  },
);

test("an answer for a machine holds only for that command on that machine", async () => {
  const grant = async (machine: Machine) => (await there("bash", { command: "git push" }, machine)).findings[0]!.grant;
  expect((await grant(web1))!.covers).toBe("git push on web1");
  expect((await grant(web1))!.key).not.toBe((await grant({ ...web1, host: "other" }))!.key);
  const local = await judge({ name: "bash", arguments: { command: "git push" } }, folders());
  expect((await grant(web1))!.key).not.toBe(local.findings[0]!.grant!.key);
  expect((await there("bash", { command: "rm $X" })).findings[0]!.grant).toBeUndefined();
});

test("a write on a machine is outside the folder, also at a path that exists here", async () => {
  const scratch = await there("write", { path: "/tmp/new", content: "" });
  expect(scratch).toEqual({ findings: [], creates: [] });
  for (const path of ["kept", join(folder, "kept"), join(folder, "new"), "/tmp/../etc/motd"]) {
    const outside = await there("write", { path, content: "" });
    expect(outside.findings.map(({ rule }) => rule)).toEqual(["outside"]);
    expect(outside.findings[0]!.grant!.covers).toBe(`write ${path} on web1`);
    expect(outside.creates).toEqual([]);
  }
});

const saved: Machine[] = [{ host: "admin@shop", name: "web1", production: true }, { host: "other" }];

const reached = async (command: string) => {
  const judged = await judge({ name: "bash", arguments: { command } }, { ...folders(), reach: productionReach(saved) });
  return judged.findings.filter(({ rule }) => rule === "reachesProduction").map(({ says }) => says);
};

test.each([
  "ssh shop uptime",
  "ssh -p 22 root@shop",
  "ssh web1 ls",
  "ssh root@203.0.113.7 ls",
  "ssh shop-alias ls",
  "ssh ssh://root@shop:22 ls",
  "scp file shop:/etc/x",
  "scp -r root@203.0.113.7:/var/log .",
  "rsync -a dist/ web1:/srv/",
  "echo ls | sftp shop",
  "H=shop; ssh $H ls",
  "bash -c 'ssh shop ls'",
  "ssh -- shop uptime",
  "ssh -S sock shop uptime",
  "ssh -tp 22 shop uptime",
  "ssh -p22 shop uptime",
  "sshpass -p secret ssh shop uptime",
  "sshpass -e ssh shop uptime",
  "sshpass -f file ssh shop uptime",
  "autossh -M 0 shop",
  "autossh -M 20000 -f -N shop",
  "H=shop; ssh root@$H ls",
  "H=shop; scp f $H:/x",
  "ssh web{1,2} ls",
])("%s reaches a production machine", async (command) => {
  expect(await reached(command)).toEqual(["reaches web1, a production machine"]);
});

test.each([
  "for h in shop web2; do ssh \"$h\" 'apt -y upgrade'; done",
  "ssh root@$H uptime",
  "scp f $H:/x",
  "rsync -a dist/ ${TARGET}:/srv/",
  "ssh $(cat host) ls",
  "cat hosts | xargs -I{} ssh {} uptime",
  "cat hosts | xargs -n1 ssh",
  "ssh web* ls",
  "scp file $TARGET",
])("%s may reach a production machine", async (command) => {
  expect(await reached(command)).toEqual(["may reach a production machine: the host is not known"]);
});

test("a host that is not known is free when no machine is marked", async () => {
  const unmarked = await judge(
    { name: "bash", arguments: { command: "ssh root@$H uptime" } },
    { ...folders(), reach: productionReach([{ host: "other" }]) },
  );
  expect(unmarked.findings.filter(({ rule }) => rule === "reachesProduction")).toEqual([]);
});

test("a port on the command line is part of the server", async () => {
  const marked = productionReach([{ host: "back", production: true }]);
  for (const command of [
    "ssh -p 2222 203.0.113.7 ls",
    "scp -P 2222 f 203.0.113.7:/x",
    "ssh -o Port=2222 203.0.113.7",
    "rsync -e 'ssh -p 2222' f 203.0.113.7:/x",
  ]) {
    const judged = await judge({ name: "bash", arguments: { command } }, { ...folders(), reach: marked });
    expect(judged.findings.map(({ says }) => says)).toContain("reaches back, a production machine");
  }
});

test("two entries are one server when ssh resolves them to the same address and port", async () => {
  const marked: Machine[] = [{ host: "shop", production: true }];
  expect(await isProduction({ host: "shop-alias" }, marked)).toBe(true);
  expect(await isProduction({ host: "root@203.0.113.7" }, marked)).toBe(true);
  expect(await isProduction({ host: "back" }, marked)).toBe(false);
  expect(await isProduction({ host: "other" }, marked)).toBe(false);
});

test("a host with its own port is the same server only at that port", async () => {
  const back: Machine[] = [{ host: "back", production: true }];
  expect(await isProduction({ host: "root@203.0.113.7:2222" }, back)).toBe(true);
  expect(await isProduction({ host: "root@203.0.113.7:2223" }, back)).toBe(false);
  const marked = productionReach([{ host: "root@203.0.113.7:2222", production: true }]);
  expect((await marked("ssh://203.0.113.7:2222")).kind).toBe("production");
  expect((await marked("back")).kind).toBe("production");
  expect((await marked("shop")).kind).toBe("elsewhere");
});

test.each([
  ["dd if=/dev/zero of=/dev/sda", "outside"],
  ["echo x > /dev/sdb", "outside"],
] as const)("on a machine, %s is asked", async (command, rule) => {
  expect(await rulesThere(command)).toContain(rule);
});

test.each(["dd if=/etc/hosts of=/dev/null", "echo x >/dev/stderr", "echo x > /var/tmp/scratch"])(
  "on a machine, %s is free",
  async (command) => {
    expect(await rulesThere(command)).toEqual([]);
  },
);

const APP = "/srv/app";

const there11: Workspace = {
  folder: APP,
  place: (path) => posix.resolve(APP, path),
  async look(paths) {
    return paths.map((path) => {
      const whole = posix.resolve(APP, path);
      const real = whole.replace(/^\/srv\/app\/out(?=\/|$)/, "/etc").replace(/\/$/, "");
      const kind = ["/srv/app/config", "/srv/app/notes.log"].includes(real) ? "file" : real === APP ? "folder" : "none";
      return { path: real, kind: real === "/srv/app/lib" ? "folder" : kind };
    });
  },
};

const inApp = (name: string, args: Record<string, unknown>) =>
  judge({ name, arguments: args }, { ...folders(), machine: web1, workspace: there11 });

test.each([
  ["write", { path: "config", content: "" }],
  ["write", { path: "/srv/app/new/file", content: "" }],
  ["edit", { path: "config", edits: [] }],
  ["bash", { command: "touch new && mkdir -p lib/sub" }],
  ["bash", { command: "echo x > new.txt; echo y >> config" }],
  ["bash", { command: "cp config config.bak" }],
  ["bash", { command: "sed -i s/a/b/ config" }],
  ["bash", { command: "cd lib && touch ../new" }],
  ["bash", { command: "echo x > notes.log" }],
  ["bash", { command: "cp -n other config" }],
])("in the start folder of a machine, %s %j is free", async (name, args) => {
  expect((await inApp(name, args)).findings).toEqual([]);
});

test.each([
  ["touch /etc/motd", "outside"],
  ["touch ../new", "outside"],
  ["touch out/hosts", "outside"],
  ["cd out && touch hosts", "outside"],
  ["touch ~/notes", "outside"],
  ["cd && touch notes", "outside"],
  ["F=~/notes; touch $F", "outside"],
  ["D=~; cd $D && touch notes", "outside"],
  ["touch $X/notes", "outside"],
  ["chmod 600 ../*", "outside"],
  ["rm config", "deletes"],
  ["sudo touch new", "sudo"],
  ["git checkout config", "discards"],
  ["git reset --hard", "discards"],
  ["systemctl stop nginx", "stops"],
  ["echo x > config", "overwrites"],
  ["cp other config", "overwrites"],
  ["mv other config", "overwrites"],
  ["cp config lib/..", "overwrites"],
  ["echo x | tee config", "overwrites"],
  ["npm install -g serve", "outside"],
] as const)("with a start folder, %s is still asked", async (command, rule) => {
  expect((await inApp("bash", { command })).findings.map((finding) => finding.rule)).toContain(rule);
});

test("an answer for a write outside the start folder covers that folder of that machine", async () => {
  const first = (await inApp("write", { path: "/etc/nginx/a.conf", content: "" })).findings[0]!.grant!;
  const second = (await inApp("write", { path: "/etc/nginx/b.conf", content: "" })).findings[0]!.grant!;
  expect(first.covers).toBe("write in /etc/nginx on web1");
  expect(second.key).toBe(first.key);
  expect((await inApp("write", { path: "/etc/a", content: "" })).findings[0]!.grant!.key).not.toBe(first.key);
});

test.each([
  "ssh other ls",
  "scp a other:b",
  "ls shop",
  "echo ssh shop",
  "rsync -a shop/ backup/",
  "scp $DIR/a other:b",
])("%s reaches none", async (command) => {
  expect(await reached(command)).toEqual([]);
});

async function judgedOnDisk(command: string) {
  const app = join(folder, "app");
  const workspace: Workspace = {
    folder: app,
    place: (path) => posix.resolve(app, path),
    async look(paths) {
      const child = Bun.spawn(["/bin/sh", "-c", lookBody(paths).join("\n")], { cwd: app, stdout: "pipe" });
      return found(await new Response(child.stdout).bytes());
    },
  };
  const judged = await judge({ name: "bash", arguments: { command } }, { ...folders(), machine: web1, workspace });
  return judged.findings.map(({ rule }) => rule);
}

test.each(["touch out/../x", "cd out && touch ../x", "touch new/../../x", "echo y > out/../x"])(
  "%s goes through a link to outside and is asked",
  async (command) => {
    expect(await judgedOnDisk(command)).toContain("outside");
  },
);

test.each(["touch in/../x", "cd in && touch ../x", "cd lib && touch ../x", "touch lib/../x"])(
  "%s stays in the start folder and is free",
  async (command) => {
    expect(await judgedOnDisk(command)).toEqual([]);
  },
);

test.each([
  "find /etc -name '*.conf' -exec sed -i s/a/b/ {} +",
  "find /etc -exec chmod 600 {} +",
  "find /etc -exec chown www {} \\;",
  "find -L /etc -execdir touch marker \\;",
  "find lib /etc -exec chmod 600 {} +",
  "ssh db1 'echo x > /srv/app/.env'",
  "docker exec app touch x",
  "kubectl exec web -- touch /srv/app/x",
  "ln -s /etc new && touch new/x",
  "ln -sfn /etc new; echo x > new/hosts",
  "env -C /etc touch x",
  "env --chdir=/etc touch x",
  "cd /etc && curl -O https://example.com/f",
  "cd /etc && wget https://example.com/f",
  "cd /etc && tar xzf /tmp/a.tgz",
  "cd /etc && unzip /tmp/a.zip",
  "tar -C /etc -xf a.tgz",
  "curl --output-dir /etc -O https://example.com/f",
  "curl -o/etc/f https://example.com/f",
  "touch */x",
  "chmod -R 700 .*",
])("with a start folder, %s is asked as a change outside", async (command) => {
  expect((await inApp("bash", { command })).findings.map(({ rule }) => rule)).toContain("outside");
});

test.each([
  "find . -name '*.conf' -exec sed -i s/a/b/ {} +",
  "find lib -exec chmod 644 {} +",
  "find /etc -name '*.conf' -exec grep port {} +",
  "sh -c 'touch new'",
  "ssh db1 'echo x > /tmp/scratch'",
  "docker exec app cat x",
  "touch new && ln -s new latest",
  "env -C lib touch x",
  "curl -O https://example.com/new",
  "wget -qO- https://example.com/f",
  "cd /tmp && curl -O https://example.com/f && tar xzf a.tgz",
  "cd /etc && tar -czf /tmp/a.tgz .",
  "cd /etc && unzip -l /tmp/a.zip",
  "tar -C /etc -czf backup.tgz .",
  "tar xzf a.tgz -C lib",
  "chmod +x *.sh",
  "sed -i s/a/b/ lib/*.conf",
])("with a start folder, %s is free", async (command) => {
  expect((await inApp("bash", { command })).findings).toEqual([]);
});

test.each(["curl -O https://example.com/config", "mv *.txt lib", "cp other conf*", "echo x > con*"])(
  "with a start folder, %s is asked as a write over a file",
  async (command) => {
    expect((await inApp("bash", { command })).findings.map(({ rule }) => rule)).toContain("overwrites");
  },
);

test.each([
  "ssh 203.0.113.7 mkdir -p 2026",
  "sftp shop:/etc/x",
  "sftp root@shop:/etc/x",
  "sftp -b batch web1:logs",
  "ssh -o HostName=shop x",
  "ssh -oHostName=shop x",
  "ssh -o 'HostName shop' x uptime",
  "scp -o HostName=203.0.113.7 f x:/etc",
  "rsync -e 'ssh -o HostName=shop' f x:/etc",
  "ssh-copy-id shop",
  "ssh-copy-id -i key.pub -p 22 root@shop",
  "ssh-copy-id -f -o HostName=shop x",
])("%s reaches the marked server", async (command) => {
  expect(await reached(command)).toEqual(["reaches web1, a production machine"]);
});

test.each([
  "ssh other mkdir -p 2026",
  "sftp other:/etc/shop",
  "ssh -o HostName=other x",
  "ssh other echo -o HostName=shop",
  "ssh-copy-id other",
  "ssh-copy-id -i shop other",
  'scp "$f" web2:/srv/',
  'rsync -a "$src" other:/srv/',
])("%s leaves the marked server alone", async (command) => {
  expect(await reached(command)).toEqual([]);
});

test.each(['scp "$f" backup', "scp web2:/srv/x $TARGET:/y"])("%s may still reach it", async (command) => {
  expect(await reached(command)).toContain("may reach a production machine: the host is not known");
});

test("only a port that ssh reads is part of the server", async () => {
  const marked = productionReach([{ host: "back", production: true }]);
  const reaches = async (command: string) => {
    const judged = await judge({ name: "bash", arguments: { command } }, { ...folders(), reach: marked });
    return judged.findings.some(({ rule }) => rule === "reachesProduction");
  };
  expect(await reaches("ssh 203.0.113.7 -p 2222 ls")).toBe(true);
  expect(await reaches("ssh 203.0.113.7 mkdir -p 2222")).toBe(false);
  expect(await reaches("ssh 203.0.113.7 ls -p2222")).toBe(false);
});

test("two names of one address are one server", async () => {
  const marked: Machine[] = [{ host: "looped", production: true }];
  expect(await isProduction({ host: "127.0.0.1" }, marked)).toBe(true);
  expect(await isProduction({ host: "127.0.0.9" }, marked)).toBe(false);
  expect(await isProduction({ host: "no-such-name.invalid" }, marked)).toBe(false);
});

test("a name is looked up once, and one without an answer in time has no address", async () => {
  const asked: string[] = [];
  const addressesOf = addressBook((host) => {
    asked.push(host);
    return host === "slow" ? new Promise<string[]>(() => {}) : Promise.resolve(["192.0.2.1"]);
  }, 20);
  expect(await addressesOf("slow")).toEqual([]);
  expect(await addressesOf("fast")).toEqual(["192.0.2.1"]);
  expect(await addressesOf("fast")).toEqual(["192.0.2.1"]);
  expect(asked).toEqual(["slow", "fast"]);
});

test("a lookup that failed or came too late is asked again", async () => {
  const answers = [[], ["192.0.2.1"]];
  const addressesOf = addressBook(async () => answers.shift() ?? [], 20);
  expect(await addressesOf("flaky")).toEqual([]);
  expect(await addressesOf("flaky")).toEqual(["192.0.2.1"]);
  expect(await addressesOf("flaky")).toEqual(["192.0.2.1"]);
});

test("a command that breaks the reader is not taken to stay away from production", async () => {
  const command = `${"echo $(".repeat(20000)}ls${")".repeat(20000)}`;
  const findings = await productionFindings(command, async () => ({ kind: "elsewhere" }));
  expect(findings.map((finding) => finding.rule)).toEqual(["reachesProduction"]);
});

test("a command for a server that breaks the reader is asked about", () => {
  const command = `${"echo $(".repeat(200)}ls${")".repeat(200)}`;
  expect(hiddenFindings(command).map((finding) => finding.rule)).toEqual(["unreadable"]);
});

test("a reach that fails counts as production, for a command and for what runs in a terminal", async () => {
  const reach = async () => {
    throw new Error("no address");
  };
  const findings = await productionFindings("ssh box uptime", reach);
  expect(findings.map((finding) => finding.rule)).toEqual(["reachesProduction"]);
  expect(await isInProduction([{ name: "ssh", command: "ssh box" }], reach)).toBe(true);
});
