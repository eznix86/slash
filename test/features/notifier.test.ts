import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appNotifier,
  logoNotifier,
  openCommand,
  osascriptCommand,
  platformNotifier,
  programs,
} from "~/support/alert.ts";
import { compileLikeTheRelease } from "~test/support/build.ts";
import { fakeMac, PLIST } from "~test/support/fake-mac.ts";

const assets = join(import.meta.dir, "..", "..", "assets");
const source = join(import.meta.dir, "..", "..", "src", "support", "notifier.applescript");
const alert = { title: "title", line: "line" };

let root: string;
let folder: string;
let app: string;
let count = 0;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "slash-notifier-"));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

function fresh() {
  folder = join(root, String(++count), "notifier");
  app = join(folder, "Slash.app");
}

async function until(condition: () => boolean) {
  while (!condition()) await Bun.sleep(5);
}

async function notified(mac: ReturnType<typeof fakeMac>) {
  appNotifier(folder, mac.programs)(alert);
  await until(() => mac.sent.some(([program]) => program === "open"));
}

const bytes = (path: string) => readFile(path);
const contents = (...parts: string[]) => join(app, "Contents", ...parts);

test("the first notification builds the app, and goes both the old way and through the app", async () => {
  fresh();
  const mac = fakeMac();
  await notified(mac);
  const temporary = mac.built[0]![2]!.replace("/Slash.app", "");
  const staged = join(temporary, "Slash.app");
  const plist = join(staged, "Contents", "Info.plist");
  expect(temporary).toStartWith(join(folder, "build-"));
  expect(mac.built).toEqual([
    ["osacompile", "-o", staged, join(temporary, "notifier.applescript")],
    ["plutil", "-convert", "json", "-o", "-", plist],
    ["plutil", "-convert", "xml1", plist],
    ["codesign", "--force", "--deep", "-s", "-", staged],
  ]);
  expect(mac.sent).toEqual([osascriptCommand(alert), ["open", "-g", "-n", app, "--args", "title", "line"]]);
  expect(JSON.parse(await readFile(contents("Info.plist"), "utf8"))).toEqual({
    CFBundleExecutable: PLIST.CFBundleExecutable,
    CFBundleIdentifier: "io.github.eznix86.slash",
    CFBundleName: "Slash",
    CFBundleDisplayName: "Slash",
    LSUIElement: true,
  });
  expect(existsSync(contents("Resources", "Assets.car"))).toBe(false);
  expect(await bytes(contents("Resources", "applet.icns"))).toEqual(await bytes(join(assets, "slash.icns")));
  expect(readdirSync(folder).sort()).toEqual(["Slash.app", "hash"]);
});

const builds = (mac: ReturnType<typeof fakeMac>) => mac.built.filter(([program]) => program === "osacompile").length;

test("a built app is used as it is", async () => {
  fresh();
  await notified(fakeMac());
  const mac = fakeMac();
  await notified(mac);
  expect(mac.built).toEqual([]);
  expect(mac.sent).toEqual([openCommand(app, alert)]);
});

async function outdated() {
  fresh();
  await notified(fakeMac());
  await writeFile(join(folder, "hash"), "of an older version");
}

test("after the script or the icon changed, the app is built again and only the new app is told", async () => {
  await outdated();
  const mac = fakeMac();
  await notified(mac);
  expect(builds(mac)).toBe(1);
  expect(mac.sent).toEqual([openCommand(app, alert)]);
});

test.each([
  ["the build", { failing: "codesign" }],
  ["open", { opens: 1 }],
])("when %s fails for a changed app, the old way is used", async (_, faults) => {
  await outdated();
  const mac = fakeMac(faults);
  appNotifier(folder, mac.programs)(alert);
  await until(() => mac.sent.some(([program]) => program === "osascript"));
  expect(mac.sent.at(-1)).toEqual(osascriptCommand(alert));
});

test("a build removes what an older build left when it was killed, and leaves one that still runs", async () => {
  fresh();
  const [old, running] = [join(folder, "build-old"), join(folder, "build-running")];
  await mkdir(old, { recursive: true });
  await mkdir(running);
  const hourAgo = new Date(Date.now() - 60 * 60_000);
  await utimes(old, hourAgo, hourAgo);
  await notified(fakeMac());
  expect(readdirSync(folder).sort()).toEqual(["Slash.app", "build-running", "hash"]);
});

test("notifications during a build go the old way and build nothing more", async () => {
  fresh();
  const mac = fakeMac();
  const notify = appNotifier(folder, mac.programs);
  notify(alert);
  notify(alert);
  await until(() => mac.sent.length === 3);
  expect(mac.sent.map(([program]) => program)).toEqual(["osascript", "osascript", "open"]);
  expect(mac.built.filter(([program]) => program === "osacompile")).toHaveLength(1);
});

async function failedOnce(faults: Parameters<typeof fakeMac>[0]) {
  fresh();
  const mac = fakeMac(faults);
  const notify = appNotifier(folder, mac.programs);
  notify(alert);
  await until(() => existsSync(join(folder, "failed")));
  return { mac, notify };
}

test.each([
  ["osacompile", { failing: "osacompile" }],
  ["plutil", { failing: "plutil" }],
  ["codesign", { failing: "codesign" }],
  ["open after the build", { opens: 1 }],
])("when %s fails, neither this process nor the next one builds again for a day", async (_, faults) => {
  const { mac, notify } = await failedOnce(faults);
  const commands = mac.built.length;
  notify(alert);
  const next = fakeMac();
  appNotifier(folder, next.programs)(alert);
  expect(mac.sent.at(-1)).toEqual(osascriptCommand(alert));
  expect(mac.built).toHaveLength(commands);
  expect(next.sent).toEqual([osascriptCommand(alert)]);
  expect(next.built).toEqual([]);
});

test.each([
  ["a day later", (failure: { at: number }) => ({ ...failure, at: failure.at - 25 * 60 * 60_000 })],
  ["for another script or icon", (failure: { at: number }) => ({ ...failure, hash: "of an older version" })],
])("a failed build is tried again %s", async (_, aged) => {
  await failedOnce({ failing: "codesign" });
  const record = join(folder, "failed");
  await writeFile(record, JSON.stringify(aged(JSON.parse(await readFile(record, "utf8")))));
  const mac = fakeMac();
  await notified(mac);
  expect(builds(mac)).toBe(1);
  expect(existsSync(record)).toBe(false);
});

test("when a built app does not open, the old way is used and the next process builds it again", async () => {
  fresh();
  await notified(fakeMac());
  const mac = fakeMac({ opens: 1 });
  const notify = appNotifier(folder, mac.programs);
  notify(alert);
  await until(() => mac.sent.length === 2);
  notify(alert);
  expect(mac.sent).toEqual([openCommand(app, alert), osascriptCommand(alert), osascriptCommand(alert)]);
  expect(mac.built).toEqual([]);
  const next = fakeMac();
  await notified(next);
  expect(builds(next)).toBe(1);
});

test("a process that ends at once still waits for open and then uses the old way", async () => {
  fresh();
  await notified(fakeMac());
  const bin = join(folder, "..", "bin");
  const told = join(bin, "told");
  await mkdir(bin);
  await writeFile(join(bin, "open"), "#!/bin/sh\nsleep 1\nexit 1\n");
  await writeFile(
    join(bin, "osascript"),
    `#!/bin/sh\nprintf '%s\\n' "$@" > '${told}.part'\nmv '${told}.part' '${told}'\n`,
  );
  await chmod(join(bin, "open"), 0o755);
  await chmod(join(bin, "osascript"), 0o755);
  const once = join(import.meta.dir, "..", "support", "notifier-once.ts");
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  expect(await Bun.spawn([process.execPath, once, folder], { env }).exited).toBe(0);
  await until(() => existsSync(told));
  expect((await readFile(told, "utf8")).trimEnd().split("\n")).toEqual(osascriptCommand(alert).slice(1));
  expect(existsSync(join(folder, "hash"))).toBe(false);
});

test("open and the build tools are stopped when they hang", async () => {
  const hanging = ["sleep", "60"];
  const [code] = await Promise.all([
    programs.open(["sh", "-c", "exec sleep 60"]),
    expect(programs.build(hanging)).rejects.toThrow(),
  ]);
  expect(code).not.toBe(0);
}, 40_000);

test("making the notifier does not look for the home folder", () => {
  const home = () => {
    throw new Error("no home");
  };
  expect(() => platformNotifier(home)).not.toThrow();
});

test.if(process.platform === "darwin")(
  "the script of the app takes quotes, dollars, new lines and a leading dash as they are",
  async () => {
    fresh();
    const hostile = { title: "-e \"$HOME\" 'x'", line: "--args\n$(touch x) `id` & \\ é" };
    const written = folder;
    await mkdir(written, { recursive: true });
    const statement = /display notification (.+) with title (.+)/;
    const saved = (value: string, name: string) =>
      `do shell script "printf %s " & quoted form of (${value}) & " > " & quoted form of "${join(written, name)}"`;
    const script = await readFile(source, "utf8");
    expect(script).toMatch(statement);
    const silent = join(written, "silent.applescript");
    await writeFile(
      silent,
      script.replace(statement, (_, line, title) => `${saved(title, "title")}\n${saved(line, "line")}`),
    );
    const built = join(written, "Silent.app");
    await programs.build(["osacompile", "-o", built, silent]);
    await programs.build([join(built, "Contents", "MacOS", "applet"), hostile.title, hostile.line]);
    expect(await readFile(join(written, "title"), "utf8")).toBe(hostile.title);
    expect(await readFile(join(written, "line"), "utf8")).toBe(hostile.line);
  },
  30_000,
);

test("notify-send gets the logo, written once", async () => {
  fresh();
  const mac = fakeMac();
  const notify = logoNotifier(folder, mac.programs);
  const logo = join(folder, "logo.png");
  notify(alert);
  expect(mac.sent[0]).toEqual(["notify-send", "--app-name=slash", `--icon=${logo}`, "--", "title", "line"]);
  expect(await bytes(logo)).toEqual(await bytes(join(assets, "logo.png")));

  await writeFile(logo, "kept");
  notify(alert);
  expect(await readFile(logo, "utf8")).toBe("kept");
});

test("notify-send is used without a logo when the logo cannot be written", async () => {
  fresh();
  const blocked = join(root, "a-file");
  await writeFile(blocked, "");
  const mac = fakeMac();
  logoNotifier(join(blocked, "notifier"), mac.programs)(alert);
  expect(mac.sent).toEqual([["notify-send", "--app-name=slash", "--", "title", "line"]]);
});

async function runs(program: string[], processes: number) {
  const meeting = join(folder, "..");
  await Bun.write(join(meeting, "arrivals"), "");
  return Promise.all(
    Array.from({ length: processes }, async () => {
      const child = Bun.spawn([...program, folder, meeting, String(processes)], { stdout: "pipe", stderr: "inherit" });
      const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
      expect(code).toBe(0);
      return JSON.parse(output) as string[][];
    }),
  );
}

test("two processes that build at once both leave a whole app and use it", async () => {
  fresh();
  const cli = join(import.meta.dir, "..", "support", "notifier-cli.ts");
  for (const sent of await runs([process.execPath, cli], 2)) {
    expect(sent).toContainEqual(openCommand(app, alert));
  }
  expect(readdirSync(folder).sort()).toEqual(["Slash.app", "hash", "logo.png"]);
  const later = fakeMac();
  await notified(later);
  expect(later.built).toEqual([]);
});

test("the compiled program carries the script, the icon and the logo", async () => {
  fresh();
  const program = join(root, "notifier-program");
  await compileLikeTheRelease(join(import.meta.dir, "..", "support", "notifier-cli.ts"), program);
  await runs([program], 1);
  expect(await readFile(contents("Resources", "script"), "utf8")).toBe(await readFile(source, "utf8"));
  expect(await bytes(contents("Resources", "applet.icns"))).toEqual(await bytes(join(assets, "slash.icns")));
  expect(await bytes(join(folder, "logo.png"))).toEqual(await bytes(join(assets, "logo.png")));
}, 60_000);

test.if(process.platform === "darwin")(
  "the tools of macOS build a signed app that carries the name and the icon of slash",
  async () => {
    fresh();
    const sent: string[][] = [];
    const send = (command: string[]) => void sent.push(command);
    const open = async (command: string[]) => (sent.push(command), 0);
    appNotifier(folder, { send, open, build: programs.build })(alert);
    await until(() => sent.length === 2);
    const plist = JSON.parse(await programs.build(["plutil", "-convert", "json", "-o", "-", contents("Info.plist")]));
    expect(plist).toMatchObject({ CFBundleIdentifier: "io.github.eznix86.slash", CFBundleDisplayName: "Slash" });
    expect(plist.LSUIElement).toBe(true);
    expect(Object.keys(plist).filter((key) => /UsageDescription|CFBundleIconName/.test(key))).toEqual([]);
    expect(existsSync(contents("Resources", "Assets.car"))).toBe(false);
    expect(await bytes(contents("Resources", "applet.icns"))).toEqual(await bytes(join(assets, "slash.icns")));
    await programs.build(["codesign", "--verify", "--deep", "--strict", app]);
  },
  30_000,
);
