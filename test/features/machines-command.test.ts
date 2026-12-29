import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { until } from "~test/support/background.ts";
import { createProject } from "~test/support/project.ts";
import { startSshd } from "~test/support/sshd.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

let sshd: Awaited<ReturnType<typeof startSshd>>;
let project: Awaited<ReturnType<typeof createProject>>;
const before = process.env.SLASH_SSH_CONFIG;

beforeAll(async () => {
  sshd = await startSshd();
  process.env.SLASH_SSH_CONFIG = sshd.config;
});
afterAll(async () => {
  restoreEnv("SLASH_SSH_CONFIG", before);
  await sshd.stop();
});
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

describe("/ machines", () => {
  const ran = async (...args: string[]) => project.run("report", args);

  test("add tests the connection, saves only the name, and list and remove work", async () => {
    expect((await ran("machines", "add", "alpha")).exitCode).toBe(0);
    expect(await project.read("machines.json")).toEqual({ machines: [{ host: "alpha" }] });
    expect((await stat(join(project.home, "machines.json"))).mode & 0o777).toBe(0o600);
    expect((await ran("machines")).stdout).toBe("alpha\talpha\n");
    expect((await ran("machine", "remove", "alpha")).exitCode).toBe(0);
    expect((await ran("machines")).stdout).toBe("No machines saved\n");
  });

  test("removing an unknown machine says where the machines are listed", async () => {
    expect((await ran("machines", "remove", "nowhere")).stderr).toEndWith(
      "There is no machine nowhere. See / machines.\n",
    );
  });

  test("a host with its own port needs no entry in the ssh config", async () => {
    const host = `127.0.0.1:${sshd.port}`;
    expect((await ran("machines", "add", host)).stderr).toContain(`Added ${host}`);
    expect(await project.read("machines.json")).toEqual({ machines: [{ host }] });
  });

  test.each([
    ["stranger", "stranger has an unknown host key. Run ssh stranger once, check the key"],
    ["shut", "shut refused the login."],
    ["-oProxyCommand=id", "Not a host name, user@host or user@host:port"],
  ])("add %s saves nothing and says why", async (host, message) => {
    const added = await ran("machines", "add", host);
    expect(added.exitCode).toBe(1);
    expect(added.stderr).toContain(message);
    expect((await ran("machines")).stdout).toBe("No machines saved\n");
  });

  test("the screen adds a host of the ssh config, marks it and removes it", async () => {
    const screen = startInTerminal(project, ["machines"]);
    await screen.shows("Add a machine");
    screen.type("\r");
    await screen.shows("› A new host");
    screen.type("\u001b[B\r");
    await screen.shows("Short name");
    screen.type("web1\r");
    await screen.shows("Start folder");
    screen.type("\r");
    await screen.shows("Is it a production machine?");
    screen.type("\r");
    await screen.shows("web1   alpha");
    screen.type("\r");
    await screen.shows("Mark as production");
    screen.type("\r");
    await screen.shows("web1   alpha   production");
    expect(await project.read("machines.json")).toEqual({
      machines: [{ host: "alpha", name: "web1", production: true }],
    });
    screen.type("x");
    await screen.shows("press x again");
    await Bun.sleep(300);
    screen.type("x");
    await screen.shows("Removed web1");
    screen.type("\u001b");
    expect(await screen.child.exited).toBe(0);
    expect(await project.read("machines.json")).toEqual({ machines: [] });
  });

  test("the screen offers auto when adding, and the two other states for a machine", async () => {
    const run = startInTerminal(project, ["machines"]);
    const shown = (part: RegExp) => until(() => (part.test(run.display()) ? true : undefined));
    const saved = async () => (await project.read("machines.json")).machines;
    await shown(/Add a machine/);
    run.type("\r");
    await shown(/› A new host/);
    run.type("\u001b[B\r");
    await shown(/Short name/);
    run.type("web1\r");
    await shown(/Start folder/);
    run.type("\r");
    await shown(/Yes, auto: a small model checks commands, and asks me when it is not sure/);
    run.type("\u001b[B\u001b[B\r");
    await shown(/web1 +alpha +production auto/);
    expect(await saved()).toEqual([{ host: "alpha", name: "web1", production: true, auto: true }]);
    expect((await ran("machines")).stdout).toBe("web1\talpha\t\tproduction auto\n");

    run.type("\r");
    await shown(/› Mark as production *\n.*Remove the production mark/);
    expect(run.display()).not.toContain("Mark as production auto");
    run.type("\r");
    await shown(/web1 +alpha +production *\n/);
    expect(await saved()).toEqual([{ host: "alpha", name: "web1", production: true }]);

    run.type("\r");
    await shown(/› Mark as production auto/);
    run.type("\u001b[B\r");
    await shown(/web1 +alpha *\n/);
    expect(await saved()).toEqual([{ host: "alpha", name: "web1" }]);
    run.type("\u001b");
    expect(await run.child.exited).toBe(0);
  });

  test("a machine added in a chat is known to the next message", async () => {
    const cli = join(import.meta.dir, "../support/machines-cli.ts");
    const chat = startInTerminal({ ...project, command: [process.execPath, cli] }, ["-i"]);
    await chat.shows("Ask anything");
    chat.type("/machines\r");
    await chat.shows("Add a machine");
    chat.type("\r");
    await chat.shows("› A new host");
    chat.type("\u001b[B\r");
    for (const question of ["Short name", "Start folder", "production machine?"]) {
      await chat.shows(question);
      chat.type("\r");
    }
    await chat.shows("Added alpha");
    await chat.shows("› alpha");
    chat.type("\u001b");
    await Bun.sleep(500);
    chat.type("hello\r");
    await chat.shows("Noted.");
    expect(await Bun.file(join(project.folder, "given.json")).text()).toContain("- alpha");
    chat.child.kill("SIGKILL");
  });
});
