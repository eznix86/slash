import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execScript, fileScript } from "~/machines/scripts.ts";
import { runSession } from "~/machines/session.ts";
import type { Lease } from "~/machines/connections.ts";

setDefaultTimeout(20_000);

const standingIn = (program: string): Lease => ({
  home: "/",
  readyWithinMs: 30_000,
  command: (remote) => ["/bin/sh", "-c", program, "ssh", remote],
  discard() {},
  [Symbol.dispose]() {},
});

const ran = (program: string) =>
  runSession(standingIn(program), {
    script: () => "touch ran",
    signal: undefined,
    stopsByEndingStdin: true,
    onBytes() {},
  });

test("a link that drops after the script left is a lost command, not an unsent one", async () => {
  const receivesThenDrops = 'printf %s "${1##* }"; IFS= read -r n; dd bs=1 count="$n" >/dev/null 2>&1; exit 255';
  expect(await ran(receivesThenDrops)).toEqual({ kind: "lost" });
});

test("a link that drops before the machine is ready got nothing", async () => {
  expect(await ran("echo refused >&2; exit 255")).toEqual({ kind: "unsent", stderr: "refused\n" });
});

test.each([
  ["when the client goes away", "end"],
  ["when the command ends and leftovers are stopped", "keep"],
] as const)("a shell without a process group of its own signals nobody else, %s", async (_name, stdin) => {
  const script = execScript({ command: "sleep 1", cwd: "/tmp", env: {}, endsLeftovers: true })("end");
  const sharing = 'sleep 30 >/dev/null 2>&1 & echo $!; exec 4<&0; /bin/sh -c "$1" <&4; echo after';
  const group = Bun.spawn(["/bin/sh", "-c", sharing, "group", script], {
    detached: true,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  });
  if (stdin === "end") await group.stdin.end();
  const output = await new Response(group.stdout).text();
  const bystander = Number(output.split("\n")[0]);
  expect(output).toEndWith("after\n");
  expect(process.kill(bystander, 0)).toBe(true);
  process.kill(bystander, "SIGKILL");
  if (stdin === "keep") await group.stdin.end();
});

async function collected(program: string, body: string[]) {
  const bytes: Uint8Array[] = [];
  const result = await runSession(standingIn(program), {
    script: fileScript(body),
    signal: undefined,
    onBytes: (part) => void bytes.push(part),
  });
  return { result, text: Buffer.concat(bytes).toString() };
}

test("output that arrives after the status is not cut off", async () => {
  const stallsOnOutput = '/bin/sh -c "$1" | { dd bs=1 count=45 2>/dev/null; sleep 0.6; cat; }';
  const { result, text } = await collected(stallsOnOutput, ["printf 'abcdefgh slash-'"]);
  expect(result).toMatchObject({ kind: "ended", exitCode: 0 });
  expect(text).toBe("abcdefgh slash-");
});

test("output that stops before its end after the status is a lost command", async () => {
  const losesTheEnd =
    'printf %s "${1##* }"; IFS= read -r n; dd bs=1 count="$n" >/dev/null 2>&1; printf abc; printf "\\n%s 0\\n" "${1##* }" >&2';
  expect((await collected(losesTheEnd, ["true"])).result).toEqual({ kind: "lost" });
});

test("a shell that never answers is given up, and nothing is sent", async () => {
  const lease = { ...standingIn("exec sleep 30"), readyWithinMs: 300 };
  const result = await runSession(lease, { script: () => "true", signal: undefined, onBytes() {} });
  expect(result).toEqual({ kind: "unsent", stderr: "its shell did not answer within 0.3 seconds" });
});

test.each([
  ["cannot be signalled", true],
  ["can be", false],
] as const)("a stop says whether a program that %s may still run", async (_name, isProtected) => {
  const folder = await mkdtemp(join(tmpdir(), "slash-stop-"));
  const pid = join(folder, "pid");
  const untouchable = isProtected
    ? `kill() { for one; do shift; [ "$one" = "$(cat ${pid} 2>/dev/null)" ] || set -- "$@" "$one"; done; command kill "$@"; }\n`
    : "";
  const escaped = `perl -MPOSIX -e 'POSIX::setsid(); open F, ">", "${pid}.new"; print F $$; close F; rename "${pid}.new", "${pid}"; sleep 30' >/dev/null 2>&1 & wait`;
  const script = execScript({ command: ["sh", "-c", escaped], cwd: folder, env: {}, endsLeftovers: false });
  const stopper = new AbortController();
  const running = runSession(standingIn('exec /bin/sh -c "$1"'), {
    script: (mark) => `${untouchable}${script(mark)}`,
    signal: stopper.signal,
    stopsByEndingStdin: true,
    onBytes() {},
  });
  while (!(await Bun.file(pid).exists())) await Bun.sleep(20);
  stopper.abort();
  expect(await running).toEqual({ kind: "aborted", mayStillRun: isProtected });
  const escapedPid = Number(await Bun.file(pid).text());
  if (isProtected) process.kill(escapedPid, "SIGKILL");
  else expect(() => process.kill(escapedPid, 0)).toThrow();
  await rm(folder, { recursive: true, force: true });
});

test("a background program that keeps writing does not hold a command that has ended", async () => {
  const folder = await mkdtemp(join(tmpdir(), "slash-busy-"));
  const writes = "i=0; while [ $i -lt 200 ] && printf . 2>/dev/null; do i=$((i+1)); sleep 0.05; done &";
  const started = performance.now();
  const bytes: Uint8Array[] = [];
  const result = await runSession(standingIn('/bin/sh -c "$1"'), {
    script: execScript({ command: `${writes} echo $! > writer`, cwd: folder, env: {}, endsLeftovers: false }),
    signal: undefined,
    stopsByEndingStdin: true,
    onBytes: (part) => void bytes.push(part),
  });
  const took = performance.now() - started;
  const writer = Number(await Bun.file(join(folder, "writer")).text());
  while (Bun.spawnSync(["kill", "-0", String(writer)]).exitCode === 0) await Bun.sleep(20);
  await rm(folder, { recursive: true, force: true });
  expect(result).toMatchObject({ kind: "ended", exitCode: 0 });
  expect(Buffer.concat(bytes).toString()).toStartWith(".");
  expect(took).toBeLessThan(5000);
});
