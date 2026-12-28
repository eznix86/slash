import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { type Invocation, readInvocations } from "~/agent/risk/invocations.ts";
import { followed } from "~/agent/risk/place.ts";
import { namesPrivate } from "~/agent/risk/secrets.ts";
import type { Install } from "~/inspect/install.ts";
import { MOST_PACKED } from "~/inspect/registry.ts";
import { pathOf, scriptInstalls } from "~/inspect/script-command.ts";
import { manifestAt, members, projectOf } from "~/inspect/tree.ts";
import type { Gathered, Limits } from "~/inspect/types.ts";
import { isRecord } from "~/support/guards.ts";
import { isWithin } from "~/support/within.ts";

const LIFECYCLE = [
  "preinstall",
  "install",
  "postinstall",
  "prepublish",
  "preprepare",
  "prepare",
  "postprepare",
  "dependencies",
  "pnpm:devPreinstall",
];
const MANAGERS = /^(npm|pnpm|yarn|bun)$/;
const RUNS_A_FILE = /^(node|tsx|ts-node|vite-node|esno|jiti|bun|deno|python[\d.]*|ruby|perl|php)$/;
const FILE_LIKE = /\/|\.([cm]?[jt]sx?|sh|bash|py|rb|pl|php|gyp)$/;
const ENDINGS = ["", ".js", ".cjs", ".mjs", "/index.js"];

const scriptsOf = (folder: string): Record<string, string> => {
  const scripts = manifestAt(folder)?.scripts;
  if (!isRecord(scripts)) return {};
  return Object.fromEntries(
    Object.entries(scripts).filter((one): one is [string, string] => typeof one[1] === "string"),
  );
};

const hasHooks = (folder: string) =>
  existsSync(join(folder, "binding.gyp")) || LIFECYCLE.some((hook) => scriptsOf(folder)[hook] !== undefined);

export function projectScripts(install: Install): Install[] {
  if (install.kind !== "npm" || install.action === "run" || install.isGlobal) return [];
  const root = projectOf(install.folder);
  return ["", ...members(root)]
    .map((member) => join(root, member))
    .filter(hasHooks)
    .map((folder) => ({ kind: "script", from: { kind: "project", path: join(folder, "package.json") } }));
}

type Called = { run: Record<string, string>; files: Set<string>; unread: string[] };

function operandOf({ program, args }: Invocation) {
  if (!RUNS_A_FILE.test(program) || args.some((word) => /^(-e|-p|-c|--eval|--print)$/.test(word.text))) return;
  return args.find((word) => !word.text.startsWith("-") && word.text !== "run");
}

function namedBy(invocation: Invocation, folder: string): string[] {
  const { program, args, line } = invocation;
  const head = line.at(-args.length - 1);
  const own = head?.text.includes("/") && !head.text.includes("node_modules/") ? head : undefined;
  const operand = operandOf(invocation);
  const ran = operand && FILE_LIKE.test(operand.text) ? operand : undefined;
  const shells = MANAGERS.test(program) ? [] : scriptInstalls(invocation, folder);
  const found = shells.flatMap((one) => {
    if (one.kind === "script" && one.from.kind === "file") return [one.from.path];
    return one.kind === "refused" ? [pathOf(one.name, folder)] : [];
  });
  return [
    ...found,
    ...[own, ran].flatMap((word) => (word ? [word.isDynamic ? word.text : pathOf(word.text, folder)] : [])),
  ];
}

function scriptRun({ program, args }: Invocation) {
  if (!MANAGERS.test(program)) return undefined;
  const words = args.map((word) => word.text).filter((word) => !word.startsWith("-"));
  return words[0] === "run" || words[0] === "run-script" ? words[1] : words[0];
}

function follow(hook: string, folder: string, scripts: Record<string, string>, called: Called) {
  const command = scripts[hook];
  if (command === undefined || called.run[hook] !== undefined) return;
  called.run[hook] = command;
  const { invocations, unreadable } = readInvocations(command, folder);
  if (unreadable !== undefined) called.unread.push(hook);
  for (const invocation of invocations) {
    const next = scriptRun(invocation);
    if (next !== undefined) follow(next, folder, scripts, called);
    for (const path of namedBy(invocation, invocation.cwd ?? folder)) called.files.add(path);
  }
}

function contentOf(path: string, root: string) {
  const found = ENDINGS.map((ending) => `${path}${ending}`).find((one) =>
    statSync(one, { throwIfNoEntry: false })?.isFile(),
  );
  if (!found || !isWithin(followed(found), followed(root)) || statSync(found).size > MOST_PACKED) return undefined;
  if (namesPrivate(found) || namesPrivate(followed(found))) return undefined;
  return { path: found, bytes: readFileSync(found) };
}

export function calledBy(manifest: string) {
  const folder = dirname(manifest);
  const scripts = scriptsOf(folder);
  const called: Called = { run: {}, files: new Set(), unread: [] };
  for (const hook of LIFECYCLE) follow(hook, folder, scripts, called);
  if (existsSync(join(folder, "binding.gyp"))) called.files.add(join(folder, "binding.gyp"));
  const root = projectOf(folder);
  const files = [...called.files].flatMap((path) => {
    const content = contentOf(path, root);
    if (!content) called.unread.push(relative(folder, path));
    return content ? [content] : [];
  });
  return { folder, root, run: called.run, files, unread: called.unread };
}

export function ownSource(manifest: string, limits: Pick<Limits, "hiddenBy">): Gathered {
  const { folder, root, run, files, unread } = calledBy(manifest);
  const own = manifestAt(folder)?.name;
  const name = `install scripts of ${typeof own === "string" ? own : basename(folder)}`;
  const hidden = [manifest, ...files.map((one) => one.path)].map(limits.hiddenBy).find((why) => why !== undefined);
  if (hidden !== undefined || unread.length > 0) {
    const finding = hidden ?? `they run what cannot be read: ${unread.slice(0, 3).join(", ")}`;
    return { candidates: [], refused: [{ name, finding, file: "" }] };
  }
  const listed = JSON.stringify({ scripts: run }, null, 2);
  const hasher = new Bun.CryptoHasher("sha256").update(listed);
  for (const { path, bytes } of files) hasher.update(relative(root, path)).update(bytes);
  return {
    refused: [],
    candidates: [
      {
        name,
        key: `script:${manifest}`,
        print: hasher.digest("hex"),
        isAsked: true,
        wasHere: false,
        fetch: async (into) => {
          const now = join(into, "now");
          await Bun.write(join(now, "package.json"), listed, { mode: 0o600 });
          for (const { path, bytes } of files) {
            await Bun.write(join(now, "called", relative(root, path)), bytes, { mode: 0o600 });
          }
          return { kind: "install script or recipe", name, folder: now, isOwn: true };
        },
      },
    ],
  };
}
