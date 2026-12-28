import { basename } from "node:path";
import { type Invocation, readInvocations } from "~/agent/risk/invocations.ts";
import type { Word } from "~/agent/risk/shell.ts";
import type { Install } from "~/inspect/install.ts";
import { isManager, managerNamed, npmInstalls } from "~/inspect/npm-command.ts";
import { scriptInstalls } from "~/inspect/script-command.ts";

const OTHER_TOOLS = [
  /^(pip|pip3|pipx) (.* )?(install|run)\b/,
  /^(python|python3) -m pip (.* )?install\b/,
  /^uv (add|sync|pip install|tool (install|run))\b/,
  /^uvx\b/,
  /^(poetry|pipenv) (.* )?(add|install)\b/,
  /^go (install|get)\b/,
  /^cargo (.* )?(install|add|binstall)\b/,
  /^brew (.* )?(install|reinstall|upgrade|bundle)\b/,
  /^kubectl krew (install|upgrade)\b/,
  /^gem (install|update)\b/,
  /^bundle (install|add|update)\b/,
  /^composer (.* )?(require|install|update|create-project)\b/,
  /^(apt|apt-get|apk|dnf|yum|zypper) (.* )?(install|add)\b/,
  /^pacman -S/,
  /^nix(-env)? (.* )?(-i|install|profile)\b/,
  /^(deno) (install|add)\b/,
  /^dotnet (add|tool install)\b/,
  /^helm (.* )?(install|upgrade|plugin install)\b/,
  /^mise (install|use)\b/,
];

const INSTALLING = /\b(npm|npx|pnpm|bun|bunx|yarn|corepack|install|add)\b/;

function otherTool({ line }: Invocation): Install[] {
  const words = line.map((word) => word.text);
  const text = [basename(words[0] ?? ""), ...words.slice(1)].join(" ").replace(/^sudo (-\S+ )*/, "");
  const matched = OTHER_TOOLS.find((pattern) => pattern.test(text));
  if (!matched) return [];
  const [tool = "", second] = text.split(" ");
  return [{ kind: "unknown", tool: tool === "kubectl" ? "kubectl krew" : second === "-m" ? "pip" : tool }];
}

const refused = (name: string, finding: string): Install => ({ kind: "refused", name, finding });

const UNNAMED = "the package name is known only when the command runs";
const ASSIGNS_A_SERVER =
  /^(?:npm_config_|pnpm_config_|bun_config_|yarn_)(@[\w.-]+:)?(?:npm_)?registry(?:_server)?=(.*)$/i;
const MOVES_CONFIG = /^(HOME|XDG_CONFIG_HOME|(npm|pnpm)_config_(userconfig|globalconfig))=/i;
const FETCHES_A_MANAGER = new Set(["use", "install", "prepare", "up", "pack"]);

function assigned({ line, variables }: Invocation) {
  const exported = [...variables].map(([name, word]) => `${name}=${word.text}`);
  return [...exported, ...line.map((word) => word.text)];
}

function withAssigned(installs: Install[], invocation: Invocation): Install[] {
  if (installs.length === 0) return installs;
  const words = assigned(invocation);
  if (words.some((word) => MOVES_CONFIG.test(word))) {
    return [refused(invocation.program, "the command names another config file")];
  }
  const named = words.flatMap((word) => {
    const found = ASSIGNS_A_SERVER.exec(word);
    return found ? [{ scope: found[1]?.slice(0, -1) ?? "", url: found[2]! }] : [];
  });
  return installs.map((install) =>
    install.kind === "npm" ? { ...install, registries: [...(install.registries ?? []), ...named] } : install,
  );
}

function wordsIn(invocation: Invocation): Word[] {
  const { line, args, program } = invocation;
  if (program === "corepack") {
    const [first, ...rest] = args;
    const name = first?.text.split("@")[0] ?? "";
    return first && managerNamed(name) ? [{ ...first, text: name }, ...rest] : [];
  }
  const at = line.findIndex((word) => isManager(word.text));
  return at < 0 || at > line.length - args.length - 1 ? [] : line.slice(at);
}

function readable(installs: Install[], dynamic: Set<string>): Install[] {
  return installs.flatMap((install): Install[] => {
    if (install.kind !== "npm") return [install];
    const specs = install.specs.filter((spec) => !dynamic.has(spec));
    return specs.length === 0 && install.specs.length > 0 ? [] : [{ ...install, specs }];
  });
}

function packagesIn(invocation: Invocation, folder: string): Install[] {
  if (invocation.program === "corepack" && FETCHES_A_MANAGER.has(invocation.args[0]?.text ?? "")) {
    return [{ kind: "unknown", tool: "corepack" }];
  }
  const words = wordsIn(invocation);
  const installs = npmInstalls({ words: words.map((word) => word.text), folder });
  const dynamic = new Set(words.filter((word) => word.isDynamic).map((word) => word.text));
  if (dynamic.size === 0) return installs;
  const isUnnamed = installs.length === 0 && words.slice(1).find((word) => !word.text.startsWith("-"))?.isDynamic;
  if (installs.length === 0 && !isUnnamed) return [];
  return [...readable(installs, dynamic), refused(words[0]!.text, UNNAMED)];
}

type Around = { isDownloading: boolean; isMaking: boolean };

function installsOf(invocation: Invocation, folder: string, around: Around): Install[] {
  if (invocation.isRemote) return [];
  const packages = withAssigned(packagesIn(invocation, invocation.cwd ?? folder), invocation);
  if (invocation.cwd === undefined && packages.length > 0) {
    return [refused(invocation.program, "the folder it installs into cannot be read")];
  }
  if (packages.length > 0) return packages;
  const other = otherTool(invocation);
  return other.length > 0 ? other : scriptInstalls(invocation, invocation.cwd ?? folder, around);
}

const DOWNLOADS = new Set(["curl", "wget"]);
const UNPACKS = new Set(["tar", "unzip"]);

const isFetching = ({ program, args }: Invocation) => {
  if (DOWNLOADS.has(program) || UNPACKS.has(program)) return true;
  const words = args.map((word) => word.text);
  if (program === "git") return words.includes("clone");
  return program === "gh" && words[0] === "repo" && words[1] === "clone";
};

function aroundOf(invocations: Invocation[]): Around {
  const isDownloading = invocations.some(({ program }) => DOWNLOADS.has(program));
  return { isDownloading, isMaking: invocations.some(isFetching) };
}

function isStep(invocation: Invocation, folder: string, installs: Install[], around: Around) {
  const { program, overwritten } = invocation;
  if (overwritten.length > 0) return false;
  if (program === "cd") return true;
  if (installsOf(invocation, folder, around).length > 0) return true;
  if (!installs.some((install) => install.kind === "script" && install.from.kind === "address")) return false;
  return DOWNLOADS.has(program) && !invocation.args.some((word) => /^(-o.+|-o|-O|--output.*)$/.test(word.text));
}

export function onlyInstalls(command: string, folder: string): boolean {
  const { invocations, unreadable } = readInvocations(command, folder);
  if (unreadable !== undefined) return false;
  const around = aroundOf(invocations);
  const installs = broughtIn(command, folder);
  return invocations.every((invocation) => isStep(invocation, folder, installs, around));
}

export function broughtIn(command: string, folder: string): Install[] {
  const { invocations, unreadable } = readInvocations(command, folder);
  const around = aroundOf(invocations);
  const installs = invocations.flatMap((invocation) => installsOf(invocation, folder, around));
  if (unreadable !== undefined && INSTALLING.test(command)) {
    installs.push(refused("the command", `it cannot be read: ${unreadable}`));
  }
  return [...new Map(installs.map((install) => [JSON.stringify(install), install])).values()];
}
