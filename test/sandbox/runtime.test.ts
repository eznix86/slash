import { expect, spyOn, test } from "bun:test";
import { mkdir, mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { rulesFor } from "~/sandbox/rules.ts";
import { startFailure, systemRuntime } from "~/sandbox/runtime.ts";
import { canSandbox } from "~test/support/sandbox.ts";

const listeners = () => [process.listenerCount("SIGINT"), process.listenerCount("SIGTERM")];

async function ran(runtime: ReturnType<typeof systemRuntime>, line: string, slashHome = "/nonexistent") {
  const { filesystem } = rulesFor({ project: undefined, slashHome });
  const wrapped = await runtime.wrap(line, filesystem, undefined);
  const child = Bun.spawn(["/bin/bash", "-c", wrapped.line], { stdout: "pipe", stderr: "ignore" });
  const output = await new Response(child.stdout).text();
  await wrapped.finish(false);
  return output;
}

test.skipIf(!canSandbox)("after an interrupt, the next command can still ask for a site", async () => {
  const asked: string[] = [];
  const before = listeners();
  const runtime = systemRuntime();
  await runtime.start(async (host) => (asked.push(host), false));
  expect(listeners()).toEqual(before);
  const ignore = () => {};
  process.on("SIGINT", ignore);
  process.kill(process.pid, "SIGINT");
  await Bun.sleep(200);
  process.off("SIGINT", ignore);
  await ran(runtime, "curl -sS -m 5 http://nowhere.invalid/");
  expect(asked).toEqual(["nowhere.invalid"]);
  await runtime.stop();
});

test.skipIf(!canSandbox)("the sandbox stays up until its last holder stops", async () => {
  const [first, second] = [systemRuntime(), systemRuntime()];
  const reset = spyOn(SandboxManager, "reset");
  await first.start(async () => false);
  await second.start(async () => false);
  expect(await startFailure()).toBeUndefined();
  await first.stop();
  expect(reset).not.toHaveBeenCalled();
  expect((await ran(second, "echo held")).trim()).toBe("held");
  await second.stop();
  expect(reset).toHaveBeenCalledTimes(1);
  reset.mockRestore();
});

test.skipIf(!canSandbox)("a reset that failed does not keep the next start from working", async () => {
  const reset = spyOn(SandboxManager, "reset");
  const runtime = systemRuntime();
  await runtime.start(async () => false);
  reset.mockRejectedValueOnce(new Error("made-up failure"));
  await expect(runtime.stop()).rejects.toThrow("made-up failure");
  reset.mockRestore();
  await SandboxManager.reset();
  const next = systemRuntime();
  expect(await next.start(async () => false)).toEqual({ kind: "ready" });
  await next.stop();
});

test.skipIf(!canSandbox || process.platform !== "linux")(
  "on Linux, only the socket of the SSH agent is reachable",
  async () => {
    await using place = await mkdtempDisposable(join(tmpdir(), "slash-sockets-"));
    const slashHome = join(place.path, "slash");
    await mkdir(join(slashHome, "_tasks"), { recursive: true });
    await using agents = await mkdtempDisposable(join(tmpdir(), "ssh-"));
    const agent = join(agents.path, "agent.sock");
    const paths = [join(place.path, "one.sock"), join(slashHome, "_tasks", "two.sock")];
    const socket = { data() {}, open: (client: { end: (text: string) => void }) => client.end("reached") };
    const servers = [agent, ...paths].map((unix) => Bun.listen({ unix, socket }));
    const runtime = systemRuntime();
    await runtime.start(async () => false);
    const connect = (unix: string) =>
      `${process.execPath} -e 'Bun.connect({ unix: "${unix}", socket: { data: (s, d) => (console.log(String(d)), s.end()) } }).catch(() => console.log("shut"))'`;
    const before = process.env.SSH_AUTH_SOCK;
    process.env.SSH_AUTH_SOCK = agent;
    for (const path of paths) expect((await ran(runtime, connect(path), slashHome)).trim()).toBe("shut");
    expect((await ran(runtime, connect(agent), slashHome)).trim()).toBe("reached");
    if (before === undefined) delete process.env.SSH_AUTH_SOCK;
    else process.env.SSH_AUTH_SOCK = before;
    await runtime.stop();
    for (const server of servers) server.stop(true);
  },
);

test.skipIf(process.platform !== "darwin")("a sandbox that cannot start a command is not ready", async () => {
  const forbidden = '(version 1)(allow default)(deny process-exec (literal "/usr/bin/sandbox-exec"))';
  const script = join(import.meta.dir, "..", "support", "sandbox-state.ts");
  const child = Bun.spawn(["/usr/bin/sandbox-exec", "-p", forbidden, process.execPath, script], {
    cwd: join(import.meta.dir, "..", ".."),
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(await new Response(child.stdout).text()).toContain("missing");
});
