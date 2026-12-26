import { expect, spyOn, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as files from "~/undo/file-state.ts";
import { createRecorder } from "~/undo/recorder.ts";
import * as snapshots from "~/undo/snapshot.ts";
import { applyUndo, type Direction, listUndo } from "~/undo/restore.ts";

const SEQUENCES = 100;
const AT_ONCE = 8;
const FILES = ["a", "b", "d/c", "d/e", "x.log"];
const LINKABLE = ["d", "lib"];

type Random = (below: number) => number;

function seeded(seed: number): Random {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

const TOKENS = /[UA]\d+(?=\n)/g;
const GLANCE = 4096;
const { MOST_BYTES } = files;

function textOf(full: string) {
  const { size } = lstatSync(full);
  if (size <= MOST_BYTES) return readFileSync(full, "utf8");
  const file = openSync(full, "r");
  const ends = Buffer.alloc(2 * GLANCE);
  readSync(file, ends, 0, GLANCE, 0);
  readSync(file, ends, GLANCE, GLANCE, size - GLANCE);
  closeSync(file);
  return `large ${size} ${ends.toString().replaceAll("\0", "")}`;
}

function sequence(folder: string, random: Random) {
  const log: string[] = [];
  let tokens = 0;
  const at = (path: string) => join(folder, path);
  const pick = <T>(list: readonly T[]) => list[random(list.length)]!;
  const paths = [...FILES, ...FILES.map((path) => path.replace("d/", "lib/"))];
  const file = () => pick(paths);
  const token = (author: "U" | "A") => `${author}${++tokens}\n`;

  function write(path: string, content: string) {
    mkdirSync(dirname(at(path)), { recursive: true });
    writeFileSync(at(path), content);
  }

  function replace(path: string, content: string) {
    write(`${path}.new`, content);
    renameSync(at(`${path}.new`), at(path));
  }

  function move(from: string, to: string) {
    mkdirSync(dirname(at(to)), { recursive: true });
    renameSync(at(from), at(to));
  }

  function linkFolder() {
    const [from, to] = random(2) ? LINKABLE : LINKABLE.toReversed();
    if (lstatSync(at(from!), { throwIfNoEntry: false })?.isSymbolicLink()) {
      unlinkSync(at(from!));
      renameSync(at(to!), at(from!));
      return `unlink ${from}`;
    }
    renameSync(at(from!), at(to!));
    symlinkSync(to!, at(from!));
    return `link ${from} -> ${to}`;
  }

  function grow(path: string) {
    truncateSync(at(path), MOST_BYTES + 1 + random(2) * GLANCE);
  }

  const onFiles = (author: "U" | "A"): (() => string)[] => [
    () => {
      const path = file();
      write(path, token(author));
      return `write ${path}`;
    },
    () => {
      const path = file();
      appendFileSync(at(path), token(author));
      return `append ${path}`;
    },
    () => {
      const path = file();
      replace(path, textOf(at(path)) + token(author));
      return `replace ${path}`;
    },
    () => {
      const path = file();
      unlinkSync(at(path));
      return `rm ${path}`;
    },
    () => {
      const [from, to] = [file(), file()];
      move(from, to);
      return `mv ${from} ${to}`;
    },
    () => {
      const [from, to] = [file(), file()];
      mkdirSync(dirname(at(to)), { recursive: true });
      copyFileSync(at(from), at(to));
      return `cp ${from} ${to}`;
    },
    () => {
      const [from, to] = [file(), file()];
      lstatSync(at(from));
      write(to, token(author));
      if (from !== to) unlinkSync(at(from));
      return `convert ${from} ${to}`;
    },
    () => {
      const path = file();
      grow(path);
      return `grow ${path}`;
    },
  ];

  const agent: (() => string)[] = [
    ...onFiles("A"),
    linkFolder,
    () => {
      const [path, target] = [file(), pick(["a", "b"])];
      symlinkSync(target, at(path));
      return `ln ${target} ${path}`;
    },
    () => {
      const rules = pick(["*.log\n", "", "*.log\nb\n"]);
      write(".gitignore", rules);
      return `ignore ${JSON.stringify(rules)}`;
    },
    () => {
      const head = at("d/.git");
      if (lstatSync(head, { throwIfNoEntry: false })) {
        rmSync(head, { recursive: true });
        return "unnest d";
      }
      mkdirSync(join(head, "objects"), { recursive: true });
      mkdirSync(join(head, "refs"));
      writeFileSync(join(head, "HEAD"), "ref: refs/heads/main\n");
      return "nest d";
    },
    () => {
      const path = file();
      chmodSync(at(path), pick([0o600, 0o755, 0o644]));
      return `chmod ${path}`;
    },
  ];

  const user = onFiles("U");

  function act(who: "agent" | "user") {
    try {
      log.push(`${who}: ${pick(who === "agent" ? agent : user)()}`);
    } catch {
      return;
    }
  }

  function seed() {
    write(".gitignore", "*.log\n");
    for (const path of FILES) if (random(4) > 0) write(path, token("U"));
    const big = pick(FILES);
    if (random(3) === 0 && lstatSync(at(big), { throwIfNoEntry: false })) grow(big);
  }

  return { log, act, seed };
}

function contentsOf(folder: string, path = ""): Record<string, string> {
  const found: Record<string, string> = {};
  for (const entry of readdirSync(join(folder, path), { withFileTypes: true })) {
    const each = join(path, entry.name);
    if (entry.name === ".git") continue;
    if (entry.isDirectory()) Object.assign(found, contentsOf(folder, each));
    else if (entry.isSymbolicLink()) found[each] = `-> ${readlinkSync(join(folder, each))}`;
    else {
      const full = join(folder, each);
      found[each] = `${(lstatSync(full).mode & 0o777).toString(8)} ${textOf(full)}`;
    }
  }
  return found;
}

const tokensIn = (folder: string) => Object.values(contentsOf(folder)).join("\n").match(TOKENS) ?? [];

type Meanwhile = () => void;

const meanwhile = new Map<string, Meanwhile>();

async function check(seed: number) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "undo-random-")));
  const folder = join(root, "project");
  const store = join(root, "home", "project", "undo");
  mkdirSync(folder);
  mkdirSync(dirname(store), { recursive: true });
  const random = seeded(seed);
  const { log, act, seed: fill } = sequence(folder, random);
  const failures: string[] = [];
  const fail = (what: string) => failures.push(`seed ${seed}: ${what}\n  ${log.join("\n  ")}`);
  const warn = (message: string) => void fail(message);
  const userTokens = new Set<string>();
  const destroyed = new Set<string>();
  let duringStep = new Set<string>();
  const keptFiles = () => {
    const kept = join(store, "kept");
    return existsSync(kept) ? tokensIn(kept) : [];
  };
  const found = () => new Set([...tokensIn(folder), ...keptFiles()]);

  function acting(who: "agent" | "user") {
    const before = tokensIn(folder);
    act(who);
    const after = new Set(tokensIn(folder));
    for (const each of before.filter((each) => !after.has(each))) {
      destroyed.add(each);
      duringStep.add(each);
    }
    for (const each of after) if (each.startsWith("U")) userTokens.add(each);
  }

  meanwhile.set(folder, () => {
    if (random(6) === 0) acting("user");
  });

  async function run() {
    const recorder = createRecorder({ store, folder, session: "one", isGlobal: false, warn });
    await recorder.begin("x");
    log.push("run");
    await recorder.beforeChange("x");
    recorder.afterChange("change");
    for (let step = 2 + random(4); step > 0; step--) {
      if (random(3) === 0) acting("user");
      else {
        await recorder.beforeChange("x");
        acting("agent");
        recorder.afterChange("change");
      }
    }
    await recorder.end();
    log.push("end");
  }

  async function step(direction: Direction, { includesChanged = false, past = 0 } = {}) {
    const offer = (await listUndo(store, folder, { past })).offers[direction];
    if (!offer) return undefined;
    const before = tokensIn(folder);
    duringStep = new Set();
    const outcome = await applyUndo(store, offer, { includesChanged });
    log.push(`${direction}: ${JSON.stringify(outcome)}`);
    const now = found();
    const lost = before.filter((each) => !now.has(each) && !duringStep.has(each));
    if (lost.length > 0) fail(`${direction} lost ${lost.join(" ")}`);
    return outcome;
  }

  async function undoAndTakeBack() {
    const offer = (await listUndo(store, folder)).offers.undo;
    if (!offer) return;
    const concurrent = meanwhile.get(folder)!;
    meanwhile.delete(folder);
    const before = contentsOf(folder);
    const outcome = await step("undo", { includesChanged: random(3) === 0 });
    if (outcome?.kind === "done" && outcome.restored.length > 0) {
      await step("back");
      const after = contentsOf(folder);
      if (!Bun.deepEquals(before, after)) {
        fail(`take back differs\n${JSON.stringify(before)}\n${JSON.stringify(after)}`);
      }
    }
    meanwhile.set(folder, concurrent);
  }

  try {
    fill();
    for (const each of tokensIn(folder)) userTokens.add(each);
    await run();
    if (random(3) === 0) await run();
    for (let step = random(3); step > 0; step--) acting("user");
    for (let round = 0; round < 2; round++) {
      await undoAndTakeBack();
      await step("undo", { includesChanged: random(2) === 0, past: random(4) === 0 ? 1 : 0 });
      for (let step = random(3); step > 0; step--) acting("user");
      if (random(3) === 0) await run();
      await step("back", { includesChanged: random(3) === 0 });
    }
    const now = found();
    const lost = [...userTokens].filter((each) => !now.has(each) && !destroyed.has(each));
    if (lost.length > 0) fail(`lost for good ${lost.join(" ")}`);
  } finally {
    meanwhile.delete(folder);
    await rm(root, { recursive: true, force: true });
  }
  return failures;
}

test("random changes, saves at any moment, undo and take back lose no content", async () => {
  const from = Number(process.env.UNDO_SEED ?? 1);
  const count = Number(process.env.UNDO_SEQUENCES ?? SEQUENCES);
  const seeds = Array.from({ length: count }, (_, index) => from + index);
  const take = snapshots.takeSnapshot;
  const replace = files.replaceFile;
  using snapshot = spyOn(snapshots, "takeSnapshot");
  snapshot.mockImplementation(async (...args) => {
    meanwhile.get(args[1].folder)?.();
    const taken = await take(...args);
    meanwhile.get(args[1].folder)?.();
    return taken;
  });
  using writing = spyOn(files, "replaceFile");
  writing.mockImplementation(async (...args) => {
    meanwhile.get(args[0])?.();
    return replace(...args);
  });
  const failures: string[] = [];
  for (let at = 0; at < seeds.length; at += AT_ONCE) {
    failures.push(...(await Promise.all(seeds.slice(at, at + AT_ONCE).map(check))).flat());
  }

  expect(failures.slice(0, 3)).toEqual([]);
}, 600_000);
