import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { alertsIn } from "~test/support/alerts.ts";
import { until, useBackground } from "~test/support/background.ts";
import { useSessions } from "~test/support/delete-sessions.ts";
import { finished } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const ASKS = "Ask anything";

const rows = (stdout: string) =>
  stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"));

test.describe("in a run", () => {
  const { project, directory, left } = useSessions();
  const nameFile = (id: string) => join(directory(), id, "name");
  const run = (...args: string[]) => project().run("naming", args);
  const listed = async (...args: string[]) => rows((await run(...args, "sessions")).stdout);
  const titles = async (...args: string[]) => (await listed(...args)).map((row) => row[1]);
  const newest = async () => (await left()).at(-1)!;

  test("the tool names the session it runs in, without a terminal, and shows one row", async () => {
    await run("first words");
    const other = await newest();
    const { stdout, stderr, exitCode } = await run("new", "name it fix the login");
    expect(exitCode).toBe(0);
    expect(stdout).toBe("tool said: This session is named: fix the login\n");
    expect(stderr).toContain("Named the session · fix the login\n");
    expect(await titles()).toEqual(["fix the login", "first words"]);
    expect(existsSync(nameFile(other))).toBe(false);
    expect((await stat(nameFile(await newest()))).mode & 0o777).toBe(0o600);
  });

  test("the name is one clean line of at most 200 characters", async () => {
    await run("name it \x1b[31mfix\x07 the\nlogin\t ");
    expect(await readFile(nameFile(await newest()), "utf8")).toBe("fix the login");
    await run("name it " + "é".repeat(300));
    expect(await readFile(nameFile(await newest()), "utf8")).toBe("é".repeat(200));
  });

  test("an empty name is an error for the model, and keeps the present name", async () => {
    await run("name it kept");
    const { stdout, exitCode } = await run("name it \x07 ");
    expect(exitCode).toBe(0);
    expect(stdout).toContain("The name is empty");
    expect(await titles()).toEqual(["kept"]);
  });

  test("a name that cannot be written is a tool error, and the run goes on", async () => {
    await run("first words");
    await mkdir(nameFile(await newest()));
    const { stdout, exitCode } = await run("name it new name");
    expect(exitCode).toBe(0);
    expect(stdout).toContain("The name was not saved: ");
    expect(await titles()).toEqual(["first words"]);
  });

  test("a reopened session knows its name from its history", async () => {
    await run("name it fix the login");
    const { stdout } = await run("which name");
    expect(stdout).toContain("This session is named: fix the login");
    expect(stdout).not.toContain("This note is from the program");
  });

  test("a name that the history does not hold is told to the model once", async () => {
    await run("first words");
    await writeFile(nameFile(await newest()), "\x1b]0;x\x07two\r\nwords\n");
    const told = 'This session is named \\"two words\\"';
    expect((await run("which name")).stdout.split(told)).toHaveLength(2);
    expect((await run("and now")).stdout.split(told)).toHaveLength(2);
    expect(await titles()).toEqual(["two words"]);
  });

  test("the global conversation is named without a question", async () => {
    await run("g", "name it monads");
    expect(await titles("g")).toEqual(["monads"]);
  });

  test("deleting a session removes its name, and the note carries it", async () => {
    await run("name it old work");
    const id = await newest();
    expect((await run("sessions", "delete", id)).stderr).toContain("Deleted: old work");
    expect(existsSync(nameFile(id))).toBe(false);
  });

  test("a chat shows the row and the name in the list and in the busy note", async () => {
    const chat = startInTerminal(project(), ["-i"], { FAUX_SCRIPT: "naming" });
    await chat.shows(ASKS);
    chat.type("name it fix the login\r");
    await chat.shows("Named the session · fix the login");
    await chat.shows(ASKS, 2);
    expect((await run("more")).stderr).toContain('on "fix the login"');
    chat.type("/s\r");
    await chat.shows("› fix the login");
    await chat.shows("esc cancel");
    chat.type("\x1b");
    await chat.shows(ASKS, 3);
    chat.type("\x1b");
    expect(await chat.child.exited).toBe(0);
  });
});

test.describe("in the background", () => {
  const { project, tasks, ended } = useBackground();

  test("a background run names its own session, and its task goes by that name", async () => {
    const alerts = join(project().root, "alerts");
    const env = { ...project().env("naming"), ALERT_FILE: alerts };
    const args = [...project().command, "-b", "name it", "fix the login"];
    await finished(Bun.spawn(args, { cwd: project().folder, env, stdout: "pipe", stderr: "pipe" }));
    await ended(1);
    await until(() => (alertsIn(alerts).length > 0 ? true : undefined));
    expect(alertsIn(alerts)[0]!.title).toBe("fix the login");
    const listed = rows((await project().run("naming", ["sessions"])).stdout);
    expect(listed.map((row) => row[1])).toEqual(["fix the login"]);
    expect((await tasks()).stdout).toContain("\tfix the login\n");
  });
});
