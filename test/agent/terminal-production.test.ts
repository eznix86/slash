import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { judgeCommand } from "~/agent/risk/judge.ts";
import { isInProduction } from "~/agent/risk/machines.ts";
import { checkedAs } from "~/agent/terminals/permission.ts";
import { startingLine, typedInto, UNKNOWN_LINE } from "~/agent/terminals/shell-lines.ts";
import { autoTrust, productionReach } from "~/machines/production.ts";
import { productionMark } from "~/machines/store.ts";
import { notScratchOfAMachine } from "~test/support/not-scratch.ts";

const before = process.env.SLASH_SSH_CONFIG;
let folder: string;

beforeAll(async () => {
  folder = await mkdtemp(join(notScratchOfAMachine(), "production-"));
  process.env.SLASH_SSH_CONFIG = join(folder, "ssh_config");
  await writeFile(process.env.SLASH_SSH_CONFIG, "");
});
afterAll(async () => {
  restoreEnv("SLASH_SSH_CONFIG", before);
  await rm(folder, { recursive: true, force: true });
});

const marked = () => productionReach([{ host: "shop.invalid", name: "shop", production: true }]);
const unmarked = () => productionReach([{ host: "shop.invalid", name: "shop" }]);
const running = (command: string) => [{ name: command.split(/[ :]/)[0]!, command }];

test.each([
  "ssh shop",
  "ssh deploy@shop.invalid tail -f log",
  "ssh",
  "ssh: /tmp/control [mux]",
  "ssh -o ProxyCommand=nc jump 22 shop",
  "ssh $HOST",
  "sudo ssh shop",
  "mosh-client -# 10.0.0.1 60001",
])("%j in front is in production while a machine is marked", async (command) => {
  expect(await isInProduction(running(command), marked())).toBe(true);
  expect(await isInProduction(running(command), unmarked())).toBe(false);
});

test.each(["ssh other.invalid", "git push origin main", "docker exec -it web sh"])(
  "%j in front is not in production",
  async (command) => {
    expect(await isInProduction(running(command), marked())).toBe(false);
  },
);

test("a call checked for a shell is not typed on once the terminal is in production", async () => {
  const checked = checkedAs(1, "shell", marked());
  expect(await checked.movedTo({ kind: "shell", running: [] })).toBeUndefined();
  expect(await checked.movedTo({ kind: "elsewhere", running: running("ssh other.invalid") })).toBe("elsewhere");
  expect(await checked.movedTo({ kind: "elsewhere", running: running("ssh shop") })).toBe("production");
});

const kindsOf = (text: string) =>
  typedInto(startingLine(undefined, "/project"), [text, ""], []).run.map((line) => line.kind);

test.each([
  "!!",
  "sudo !!",
  "!rm",
  "cat !$",
  "echo !-2",
  "!?push?",
  'echo "!!"',
  "^old^new",
  "echo '!' !!",
  "echo \\'!!",
])("%j takes from the history, so it cannot be read", (text) => {
  expect(kindsOf(text)).toEqual(["history"]);
});

test.each([
  "echo '!!'",
  "test a != b",
  "! true",
  "[ ! -f x ]",
  "echo hi!",
  'echo "wow!"',
  "echo \\!\\!",
  "echo $!",
  "echo ${!name}",
  "ls [!a]*",
])("%j is read as it is", (text) => {
  expect(kindsOf(text)).toEqual(["read"]);
});

const place = () => ({ cwd: folder, isGlobal: false, made: new Set<string>() });

test("a line that goes to another host has no free folder", async () => {
  const command = `rm -rf ${folder}/build`;
  expect((await judgeCommand(command, place())).findings).toEqual([]);
  const { findings } = await judgeCommand(command, place(), { kind: "elsewhere" });
  expect(findings.length).toBeGreaterThan(0);
  expect(findings.map(({ grant }) => grant)).toEqual(findings.map(() => undefined));
});

test("a saved machine without auto is read as before, and auto without production is normal", async () => {
  const before = { host: "shop.invalid", production: true };
  expect(productionMark(before)).toBe("production");
  expect(await autoTrust(before, [before])).toEqual({ kind: "asks" });
  const alone = { host: "shop.invalid", auto: true };
  expect(productionMark(alone)).toBe("normal");
  expect(await autoTrust(alone, [alone])).toEqual({ kind: "asks" });
});

const UNREADABLE = `${"echo $(".repeat(20000)}ls${")".repeat(20000)}`;

test("a terminal started with a command that cannot be read starts with an unknown line", () => {
  expect(startingLine(UNREADABLE, "/project")).toEqual(UNKNOWN_LINE);
});

test("a typed line that cannot be read is unread, and the folder is lost after it", () => {
  const { run, after } = typedInto(startingLine(undefined, "/project"), [UNREADABLE, ""], []);
  expect(run.map((line) => line.kind)).toEqual(["unread"]);
  expect(after.at).toEqual({ kind: "lost" });
});
