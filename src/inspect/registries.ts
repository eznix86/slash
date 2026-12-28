import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { Manager, Named, NpmInstall } from "~/inspect/install.ts";
import { userPath } from "~/inspect/manager.ts";
import { isRecord } from "~/support/guards.ts";

const PUBLIC_HOSTS = ["registry.npmjs.org", "registry.yarnpkg.com"];
const ASKED_WITHIN_MS = 10_000;

const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");

const record = (value: unknown) => (isRecord(value) ? value : {});

const filled = (value: string) =>
  value.replace(/\$\{([^}?]+)\??\}/g, (written, name: string) => process.env[name] ?? written);

const unquoted = (value: string) => value.trim().replace(/^["']|["']$/g, "");

function inLines(text: string, pattern: RegExp): Named[] {
  return text.split("\n").flatMap((line) => {
    const found = pattern.exec(line);
    return found ? [{ scope: found[1] ?? "", url: filled(unquoted(found[2]!)) }] : [];
  });
}

const npmrc = (path: string) => inLines(read(path), /^\s*(?:(@[\w.-]+):)?registry\s*=\s*(.*)$/);

const yarnrc = (path: string) => inLines(read(path), /^\s*"?(?:(@[\w.-]+):)?registry"?\s+(.*)$/);

const urlOf = (value: unknown) =>
  typeof value === "string" ? value : typeof record(value).url === "string" ? (record(value).url as string) : undefined;

function named(entries: [string, unknown][]): Named[] {
  return entries.flatMap(([scope, value]) => {
    const url = urlOf(value);
    return url === undefined ? [] : [{ scope: scope && `@${scope.replace(/^@/, "")}`, url: filled(url) }];
  });
}

function bunfig(path: string) {
  const install = record(record(Bun.TOML.parse(read(path))).install);
  return named([["", install.registry], ...Object.entries(record(install.scopes))]);
}

function yarnYaml(path: string) {
  const config = record(Bun.YAML.parse(read(path) || "{}"));
  const scopes = Object.entries(record(config.npmScopes));
  return named([
    ["", config.npmRegistryServer],
    ...scopes.map(([scope, value]) => [scope, record(value).npmRegistryServer] as [string, unknown]),
  ]);
}

function pnpmYaml(path: string) {
  const config = record(Bun.YAML.parse(read(path) || "{}"));
  const listed = Object.entries(record(config.registries)).map(
    ([scope, value]) => [scope === "default" ? "" : scope, value] as [string, unknown],
  );
  return named([["", config.registry], ...listed]);
}

const variable = (name: string) => process.env[name] ?? process.env[name.toUpperCase()];

async function globalNpmrc(cwd: string) {
  const PATH = userPath().join(delimiter);
  const program = Bun.which("npm", { PATH });
  if (!program) return undefined;
  const child = Bun.spawn([program, "config", "get", "globalconfig"], {
    cwd,
    env: { ...process.env, PATH },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    signal: AbortSignal.timeout(ASKED_WITHIN_MS),
  });
  const path = (await child.stdout.text()).trim();
  return (await child.exited) === 0 ? path : undefined;
}

function configHomes() {
  return [process.env.XDG_CONFIG_HOME, join(homedir(), ".config"), join(homedir(), "Library", "Preferences")].filter(
    (folder) => folder !== undefined,
  );
}

const OF_MANAGER: Record<Manager, (folders: string[]) => Named[]> = {
  npm: () => [],
  pnpm: (folders) => [
    ...folders.flatMap((folder) => pnpmYaml(join(folder, "pnpm-workspace.yaml"))),
    ...configHomes().flatMap((home) => [
      ...npmrc(join(home, "pnpm", "rc")),
      ...pnpmYaml(join(home, "pnpm", "config.yaml")),
    ]),
  ],
  bun: (folders) =>
    [
      ...folders.map((folder) => join(folder, "bunfig.toml")),
      join(homedir(), ".bunfig.toml"),
      ...(process.env.XDG_CONFIG_HOME ? [join(process.env.XDG_CONFIG_HOME, ".bunfig.toml")] : []),
    ].flatMap(bunfig),
  yarn: (folders) =>
    [...folders, homedir()].flatMap((folder) => [
      ...yarnrc(join(folder, ".yarnrc")),
      ...yarnYaml(join(folder, ".yarnrc.yml")),
    ]),
};

function inEnvironment(): Named[] {
  const names = /^(?:npm_config_|pnpm_config_|bun_config_|yarn_)(@[\w.-]+:)?(?:npm_)?registry(?:_server)?$/i;
  return Object.entries(process.env).flatMap(([name, url]) => {
    const found = names.exec(name);
    return found && url ? [{ scope: found[1]?.slice(0, -1) ?? "", url }] : [];
  });
}

export async function registriesOf({ manager, folder, registries = [] }: NpmInstall, root: string, scratch: string) {
  const folders = [...new Set([root, folder])];
  const user = variable("npm_config_userconfig") ?? join(homedir(), ".npmrc");
  const global = variable("npm_config_globalconfig") ?? (await globalNpmrc(scratch));
  const prefix = variable("npm_config_prefix");
  const files = [
    ...folders.map((one) => join(one, ".npmrc")),
    user,
    ...(global ? [global] : []),
    ...(prefix ? [join(prefix, "etc", "npmrc")] : []),
  ];
  return [...registries, ...inEnvironment(), ...files.flatMap(npmrc), ...OF_MANAGER[manager](folders)];
}

export function elsewhere(name: string, registries: Named[], registry: string) {
  const scope = name.startsWith("@") ? name.split("/")[0]! : "";
  const own = registries.filter((one) => scope !== "" && one.scope === scope);
  const relevant = own.length > 0 ? own : registries.filter((one) => one.scope === "");
  const allowed = [...PUBLIC_HOSTS, new URL(registry).host];
  const hosts = relevant.map(({ url }) => URL.parse(url)?.host || "a server that cannot be read");
  return hosts.find((host) => !allowed.includes(host));
}

export const fromElsewhere = (host: string) => `it comes from ${host}, not the public registry`;
