import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createReadTool } from "@earendil-works/pi-durable/tools";
import { notScratchOfAMachine } from "~test/support/not-scratch.ts";
import { png } from "~test/support/pictures.ts";
import { createProject } from "~test/support/project.ts";
import { startSshd } from "~test/support/sshd.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

const cli = join(import.meta.dir, "../support/machines-cli.ts");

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
const asking = (asksBeforeRisky: boolean) => project.save({ asksBeforeRisky });

beforeEach(async () => {
  project = await createProject({ command: [process.execPath, cli], parent: notScratchOfAMachine() });
  await asking(false);
});
afterEach(() => project.remove());

type Saved = { host: string; name?: string; folder?: string; production?: boolean; auto?: boolean };

const save = (...machines: Saved[]) => writeFile(join(project.home, "machines.json"), JSON.stringify({ machines }));

const remote = () => ({ host: "alpha", name: "web1", folder: project.root });

async function called(calls: [string, object][][], env: Record<string, string> = {}) {
  const child = Bun.spawn([...project.command, "go"], {
    cwd: project.folder,
    env: { ...project.env("report"), ...env, FAUX_CALLS: JSON.stringify(calls) },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  const code = await child.exited;
  if (code !== 0) console.error(stderr);
  expect(code).toBe(0);
  return { results: calls.length ? (JSON.parse(stdout.split("\n")[0]!) as string[]) : [], stdout, stderr };
}

type Given = { prompt: string; tools: { name: string; parameters: { properties: object } }[] };

async function given() {
  await called([]);
  return JSON.parse(await readFile(join(project.folder, "given.json"), "utf8")) as Given;
}

test("without a saved machine no tool has the machine argument and nothing is said about machines", async () => {
  const { prompt, tools } = await given();
  expect(prompt).not.toContain("SSH");
  expect(JSON.stringify(tools.filter((tool) => !tool.name.endsWith("_machine")))).not.toContain("machine");
  expect(tools.find((tool) => tool.name === "read")!.parameters).toEqual(
    JSON.parse(JSON.stringify(createReadTool().parameters)),
  );
});

test("saved machines are listed in the instructions and the tools take one", async () => {
  await save(remote(), { host: "stuck", production: true });
  const { prompt, tools } = await given();
  expect(prompt).toContain("- web1\n- stuck (production)\n");
  for (const name of ["bash", "read", "write", "edit"]) {
    expect(Object.keys(tools.find((tool) => tool.name === name)!.parameters.properties)).toContain("machine");
  }
  expect(Object.keys(tools.find((tool) => tool.name === "bash")!.parameters.properties)).toContain("background");
});

test("the tools work on the machine, and without the argument on this computer", async () => {
  await save(remote());
  const { results, stderr } = await called([
    [["write", { machine: "web1", path: "there.txt", content: "first\n" }]],
    [["edit", { machine: "web1", path: "there.txt", edits: [{ oldText: "first", newText: "second" }] }]],
    [["read", { machine: "web1", path: "there.txt" }]],
    [["bash", { machine: "web1", command: "pwd; cat there.txt" }]],
    [["bash", { command: "pwd" }]],
  ]);
  expect(results.slice(2)).toEqual(["second\n", `${project.root}\nsecond\n`, `${project.folder}\n`]);
  expect(await readFile(join(project.root, "there.txt"), "utf8")).toBe("second\n");
  expect(stderr).toContain("tool write web1:there.txt");
  expect(stderr).toContain("tool bash on web1 · pwd; cat there.txt");
});

test("a large image on a machine is made smaller, not refused", async () => {
  await writeFile(join(project.root, "wide.png"), png(3024, 1964));
  await save(remote());
  const { results } = await called([[["read", { machine: "web1", path: "wide.png" }]]]);
  expect(results[0]).toContain("Resized from 3024x1964 to 2000x1299.");
});

test("without a terminal a production machine can be read and every change is refused", async () => {
  await writeFile(join(project.root, "config"), "port 80\n");
  await save({ ...remote(), production: true });
  const { results } = await called([
    [["read", { machine: "web1", path: "config" }]],
    [["bash", { machine: "web1", command: "touch ran" }]],
    [["bash", { machine: "web1", command: "touch ran", background: true }]],
    [["write", { machine: "web1", path: "config", content: "gone" }]],
    [["edit", { machine: "web1", path: "config", edits: [{ oldText: "80", newText: "81" }] }]],
  ]);
  expect(results[0]).toBe("port 80\n");
  for (const refused of results.slice(1))
    expect(refused).toContain("so it did not run. It works on a production machine.");
  expect(await readFile(join(project.root, "config"), "utf8")).toBe("port 80\n");
  expect(await Bun.file(join(project.root, "ran")).exists()).toBe(false);
});

test("only a saved name can be used", async () => {
  await save(remote());
  const { results } = await called([[["bash", { machine: "beta", command: "true" }]]]);
  expect(results[0]).toContain('There is no machine "beta". Machines: web1.');
});

test("a background command runs on the machine, and its title names it", async () => {
  await save(remote());
  const { results, stderr } = await called([
    [["bash", { machine: "web1", command: "pwd > where", background: true }]],
    [["bash", { command: "for i in $(seq 100); do [ -s ../where ] && break; sleep 0.05; done" }]],
  ]);
  expect(results[0]).toContain("Started in the background as command 1");
  expect(await readFile(join(project.root, "where"), "utf8")).toBe(`${project.root}\n`);
  expect(stderr).toContain("web1 · pwd > where");
});

test("an explore subagent finds and searches on the machine", async () => {
  await save(remote());
  await writeFile(join(project.root, "it's here.ts"), "const needle = 1;\u2028\n");
  const { results } = await called([
    [["agent", { kind: "explore", title: "look there", task: "look" }]],
    [["find", { machine: "web1", glob: "*.ts" }]],
    [["grep", { machine: "web1", pattern: "need[a-z]+", glob: "*.ts" }]],
  ]);
  expect(JSON.parse(results[0]!)).toEqual(["it's here.ts", "it's here.ts:1:const needle = 1;\u2028"]);
});

test("every row on the screen names the machine", async () => {
  await save(remote());
  await writeFile(join(project.root, "nginx.conf"), "listen 80;\n");
  const calls = [
    [["bash", { machine: "web1", command: "echo up" }]],
    [["read", { machine: "web1", path: join(project.root, "nginx.conf") }]],
    [["bash", { machine: "web1", command: "exit 3" }]],
  ];
  const run = startInTerminal(project, ["go"], { FAUX_CALLS: JSON.stringify(calls) });
  await run.child.exited;
  const screen = run.display();
  expect(screen).toContain("Ran on web1 · echo up");
  expect(screen).toContain(`Read web1:${join(project.root, "nginx.conf")}`);
  expect(screen).toContain("Exited 3 on web1 · exit 3");
});

test("with no machine saved, a call that names one works nowhere", async () => {
  await writeFile(join(project.folder, "here"), "kept\n");
  const { results } = await called([
    [["write", { machine: "web1", path: "here", content: "gone" }]],
    [["edit", { machine: "web1", path: "here", edits: [{ oldText: "kept", newText: "gone" }] }]],
    [["read", { machine: "web1", path: "here" }]],
    [["bash", { machine: "web1", command: "touch ran" }]],
    [["bash", { machine: "web1", command: "touch ran", background: true }]],
    [["agent", { kind: "explore", title: "look", task: "look" }]],
    [["grep", { machine: "web1", pattern: "kept" }]],
  ]);
  const unknown = 'There is no machine "web1". Machines: none.';
  for (const refused of results.slice(0, 3)) expect(refused).toContain(unknown);
  expect(JSON.parse(results[5]!)[0]).toContain("machine: unknown field");
  for (const refused of results.slice(3, 5)) expect(refused).toContain("machine: unknown field");
  expect(await readFile(join(project.folder, "here"), "utf8")).toBe("kept\n");
  expect(await Bun.file(join(project.folder, "ran")).exists()).toBe(false);
});

test("edits of a link and of its target in one step are both kept", async () => {
  await save(remote());
  await writeFile(join(project.root, "target"), "one\ntwo\n");
  await symlink("target", join(project.root, "link"));
  await called([
    [
      ["edit", { machine: "web1", path: "target", edits: [{ oldText: "one", newText: "1" }] }],
      ["edit", { machine: "web1", path: "link", edits: [{ oldText: "two", newText: "2" }] }],
    ],
  ]);
  expect(await readFile(join(project.root, "target"), "utf8")).toBe("1\n2\n");
});

test("one production entry marks every machine of that host", async () => {
  await save(remote(), { host: "alpha", name: "web2", production: true });
  const { results } = await called([[["bash", { machine: "web1", command: "touch ran" }]]]);
  expect(results[0]).toContain("so it did not run. It works on a production machine.");
  expect(await Bun.file(join(project.root, "ran")).exists()).toBe(false);
});

test("a background command on a machine says that it left processes", async () => {
  await save(remote());
  const calls: [string, object][][] = [[["bash", { machine: "web1", command: "sleep 60 &", background: true }]]];
  const { stdout } = await called(calls, { FAUX_TOLD: "1" });
  expect(stdout).toContain("It left processes running, which were stopped. Run the command without &.");
});

test("on a production machine every change asks, with the machine in the line and only once", async () => {
  await writeFile(join(project.root, "config"), "port 80\n");
  await save({ ...remote(), production: true });
  await asking(true);
  const calls = [
    [["bash", { machine: "web1", command: "git push" }]],
    [["write", { machine: "web1", path: "config", content: "port 81\n" }]],
  ];
  const run = startInTerminal(project, ["go"], { FAUX_CALLS: JSON.stringify(calls) });
  await run.shows("y once");
  expect(run.display()).toContain("Run this on web1 (alpha)?  production\n\n  git push\n\n  It pushes to a remote.");
  expect(run.display()).not.toContain("a in this session");
  run.type("n");
  await run.shows("Why not?");
  const armed = run.screen().split("y once").length;
  run.type("\r");
  await run.shows("Write this on web1 (alpha)?  production");
  await run.shows("y once", armed);
  run.type("y");
  expect(await run.child.exited).toBe(0);
  expect(await readFile(join(project.root, "config"), "utf8")).toBe("port 81\n");
});

test("without a terminal a change on a machine counts as outside the folder", async () => {
  await save(remote());
  await asking(true);
  const { results } = await called([[["write", { machine: "web1", path: "../there.txt", content: "x" }]]]);
  expect(results[0]).toContain("so it did not run. It changes things outside this folder.");
  expect(await Bun.file(join(project.root, "../there.txt")).exists()).toBe(false);
});

test("without a terminal the start folder of a machine is free for changes, and nothing else is", async () => {
  await save(remote());
  await asking(true);
  await writeFile(join(project.root, "config"), "port 80\n");
  const elsewhere = await mkdtemp(join(notScratchOfAMachine(), "slash-elsewhere-"));
  await symlink(elsewhere, join(project.root, "out"));
  const { results } = await called([
    [["write", { machine: "web1", path: "there.txt", content: "x" }]],
    [["edit", { machine: "web1", path: "config", edits: [{ oldText: "80", newText: "81" }] }]],
    [["bash", { machine: "web1", command: "echo y > new && cp config config.bak && cat new" }]],
    [["bash", { machine: "web1", command: "echo z > new" }]],
    [["write", { machine: "web1", path: "out/there.txt", content: "x" }]],
  ]);
  expect(await readFile(join(project.root, "config"), "utf8")).toBe("port 81\n");
  expect(results[2]).toBe("y\n");
  expect(results[3]).toContain("so it did not run. It writes over a file that git cannot bring back.");
  expect(results[4]).toContain("so it did not run. It changes things outside this folder.");
  expect(await Bun.file(join(elsewhere, "there.txt")).exists()).toBe(false);
  await rm(elsewhere, { recursive: true, force: true });
});

test("a machine that starts in the home folder has no free folder", async () => {
  await save({ ...remote(), folder: "~" });
  await asking(true);
  const { results } = await called([[["write", { machine: "web1", path: "slash-never-written", content: "x" }]]]);
  expect(results[0]).toContain("so it did not run. It changes things outside this folder.");
});

test("with asking off, a command here that reaches a production machine is still asked", async () => {
  await save({ ...remote(), production: true });
  const { results } = await called([[["bash", { command: 'ssh -F "$SLASH_SSH_CONFIG" alpha true && touch ran' }]]]);
  expect(results[0]).toContain("so it did not run. It reaches web1, a production machine.");
  expect(await Bun.file(join(project.folder, "ran")).exists()).toBe(false);
});

test.each([
  ["saved again with another host", [{ host: "beta", name: "web1" }], "is now beta"],
  ["removed", [], "is now removed"],
])("a machine that is %s while its question is open runs nothing", async (_name, after, told) => {
  await save(remote());
  await asking(true);
  const calls = [[["bash", { machine: "web1", command: "git push; touch ran" }]]];
  const run = startInTerminal(project, ["go"], { FAUX_CALLS: JSON.stringify(calls) });
  await run.shows("y once");
  await save(...after);
  run.type("y");
  expect(await run.child.exited).toBe(0);
  expect(run.display().replace(/\s+/g, " ")).toContain("was changed while the question was open");
  expect(run.display().replace(/\s+/g, " ")).toContain(told);
  expect(await Bun.file(join(project.root, "ran")).exists()).toBe(false);
});

test("the row of a command on an auto machine says who judged it", async () => {
  await save({ ...remote(), production: true, auto: true });
  const calls = [[["bash", { machine: "web1", command: "echo up", judge: "big" }]]];
  const verdict = JSON.stringify({ verdict: "safe", reason: "only reads" });
  const run = startInTerminal(project, ["go"], { FAUX_CALLS: JSON.stringify(calls), FAUX_JUDGE: verdict });
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("Ran on web1 · echo up · big: safe");
});
