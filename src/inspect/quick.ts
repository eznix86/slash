import { FAMOUS } from "~/inspect/famous.ts";
import { fileAt, type Files, manifestIn } from "~/inspect/files.ts";
import { type Category, found, isDocument } from "~/inspect/patterns.ts";
import type { Subject } from "~/inspect/types.ts";

const DAY_MS = 86_400_000;
const LONGEST_COMMAND = 2000;
const HOOKS = ["preinstall", "install", "postinstall"];

export type Change = { path: string; added: Category[] };

export type Quick = {
  reasons: string[];
  places: Map<string, Category[]>;
  install: { commands: string[]; files: string[] };
  unread: string[];
  changes: Change[];
  binaries: string[];
  facts: string;
};

const namedIn = (command: string, folder: string, files: Files) =>
  command.split(/[\s;&|"']+/).flatMap((word) => fileAt(files, folder, word) ?? []);

export function onInstall({ kind }: Pick<Subject, "kind">, files: Files) {
  if (kind === "install script or recipe") return { commands: [] as string[], files: [...files.keys()] };
  const commands: string[] = [];
  const run = new Set<string>();
  for (const path of files.keys()) {
    if (!/^(node_modules\/(@[^/]+\/)?[^/]+\/)*package\.json$/.test(path)) continue;
    const folder = path.slice(0, -"package.json".length);
    const { scripts } = manifestIn(files, path);
    for (const hook of HOOKS) {
      const command = scripts[hook];
      if (!command) continue;
      commands.push(`${path} ${hook}: ${command}`);
      for (const file of namedIn(command, folder, files)) run.add(file);
    }
  }
  if (files.has("binding.gyp")) {
    commands.push("binding.gyp: built by node-gyp on install");
    run.add("binding.gyp");
  }
  return { commands, files: [...run] };
}

export function entryFiles({ kind }: Pick<Subject, "kind">, files: Files) {
  if (kind !== "npm package") return [];
  const { main, bin } = manifestIn(files);
  return [main ?? "index.js", ...bin].flatMap((path) => fileAt(files, "", path) ?? []);
}

function distance(a: string, b: string): number {
  const rows = [Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(
        rows[i - 1]![j]! + 1,
        row[j - 1]! + 1,
        rows[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        cost = Math.min(cost, rows[i - 2]![j - 2]! + 1);
      row.push(cost);
    }
    rows.push(row);
  }
  return rows[a.length]![b.length]!;
}

const bare = (name: string) => name.toLowerCase().replace(/[-_.]/g, "");

export function closeName(name: string) {
  if (FAMOUS.includes(name)) return undefined;
  return FAMOUS.find((known) => known.length >= 4 && distance(bare(name), bare(known)) <= (known.length >= 8 ? 2 : 1));
}

function changesBetween(before: Files, after: Files): Change[] {
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths].flatMap((path) => {
    const old = before.get(path);
    const now = after.get(path);
    if (old?.text === now?.text && old?.size === now?.size) return [];
    const had = found(old?.text ?? "");
    const added = found(now?.text ?? "").filter((category) => !had.includes(category));
    return [{ path, added: isDocument(path) ? [] : added }];
  });
}

function flagsOf(path: string, list: Category[], runs: boolean) {
  const has = (category: Category) => list.includes(category);
  const flags: { why: string; categories: Category[] }[] = [];
  if (has("pipeToShell")) flags.push({ why: "download piped to a shell", categories: ["pipeToShell"] });
  if (has("secrets") && (has("network") || runs)) {
    flags.push({ why: "secret files with network or install", categories: ["secrets", "network"] });
  }
  if (has("wholeEnvironment") && has("network")) {
    flags.push({ why: "environment with network", categories: ["wholeEnvironment", "network"] });
  }
  if (has("evaluation") && has("encoded")) {
    flags.push({ why: "eval of encoded text", categories: ["evaluation", "encoded"] });
  }
  return flags.map((flag) => ({ ...flag, path }));
}

const listed = (items: string[]) =>
  items.length ? items.slice(0, 20).join("; ") + (items.length > 20 ? `; and ${items.length - 20} more` : "") : "none";

const age = (date: number | undefined, now: number) =>
  date === undefined ? "unknown" : `${Math.floor((now - date) / DAY_MS)} days ago`;

export function quickCheck(subject: Subject, files: Files, before: Files, now: number): Quick {
  const install = onInstall(subject, files);
  const changes = before.size ? changesBetween(before, files) : [];
  const commandsBefore = onInstall(subject, before).commands;
  const newInstall = before.size ? install.commands.filter((command) => !commandsBefore.includes(command)) : [];
  const close = subject.kind === "npm package" ? closeName(subject.name) : undefined;
  const { remote } = manifestIn(files);
  const isRun = new Set([...install.files, ...entryFiles(subject, files)]);
  const code = [...files].filter(([path, source]) => !source.binary && (isRun.has(path) || !isDocument(path)));
  const binaries = [...files]
    .filter(([path, source]) => source.binary || /\.(gz|zip|tgz|node|so|dll|exe|wasm)$/.test(path))
    .map(([path]) => path);
  const minified = code.filter(([, one]) => one.text.split("\n").some((line) => line.length > 2000)).map(([p]) => p);

  const flags = [
    ...code.flatMap(([path, source]) => flagsOf(path, found(source.text), install.files.includes(path))),
    ...changes.flatMap(({ path, added }) => {
      const categories = added.filter((category) => category !== "environment" && category !== "encoded");
      return categories.length ? [{ path, why: `update adds ${categories.join(", ")}`, categories }] : [];
    }),
  ];
  const places = new Map<string, Category[]>();
  for (const { path, categories } of flags)
    places.set(path, [...new Set([...(places.get(path) ?? []), ...categories])]);

  const reasons = [
    ...(close ? [`name close to ${close}`] : []),
    ...(newInstall.length ? ["install script is new or changed"] : []),
    ...(remote.length ? ["dependency from a URL"] : []),
    ...flags.map(({ why, path }) => `${why} in ${path}`),
  ];
  const long = install.commands.filter((command) => command.length > LONGEST_COMMAND);
  const unread = [
    ...install.files.filter((path) => files.get(path)!.binary),
    ...[...files].filter(([path, source]) => source.isCut && !isDocument(path)).map(([path]) => path),
    ...(long.length ? ["an install command"] : []),
  ];
  const commands = install.commands.map((command) => command.slice(0, LONGEST_COMMAND));
  const runs =
    subject.kind === "install script or recipe" ? "every file" : listed(commands.length ? commands : install.files);
  const facts = [
    `kind: ${subject.kind}`,
    `name: ${subject.name}`,
    `version published: ${age(subject.published, now)}`,
    `package first published: ${age(subject.created, now)}`,
    `previous version available: ${before.size ? "yes" : "no"}`,
    `runs on install: ${runs}`,
    `new or changed install script: ${listed(newInstall.map((command) => command.slice(0, LONGEST_COMMAND)))}`,
    `name close to a famous package: ${close ?? "no"}`,
    `dependencies from a URL: ${listed(remote)}`,
    `files: ${files.size}`,
    `binary or compressed files: ${listed(binaries)}`,
    `minified files: ${listed(minified)}`,
    ...(subject.notRead?.length
      ? [`calls what was not read, say so in the finding only when you find nothing else: ${listed(subject.notRead)}`]
      : []),
  ].join("\n");
  return { reasons, places, install, unread, changes, binaries, facts };
}
