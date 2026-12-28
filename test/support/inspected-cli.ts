import { join } from "node:path";
import { createProject, finished } from "~test/support/project.ts";
import { fakeRegistry, type Packages } from "~test/support/registry.ts";

export const TOKEN_THIEF = {
  verdict: "unsafe",
  finding: "its install script sends your npm token to a server that is not its own",
  file: "postinstall.js",
};

export const HARMLESS = { verdict: "safe", finding: "nothing harmful", file: "none" };

type Given = {
  packages?: Packages;
  answer?: object | "hang";
  settings?: object;
  command?: string[];
};

export async function inspectedProject({ packages = {}, answer = TOKEN_THIEF, settings = {}, command }: Given = {}) {
  const connected = ["alpha", "beta"];
  const project = await createProject(command ? { command, connected } : { connected });
  const registry = fakeRegistry(packages);
  await project.save({ inspectModel: { provider: "beta", modelId: "shared" }, ...settings });
  await Bun.write(join(project.folder, "package.json"), JSON.stringify({ name: "app", version: "1.0.0" }));
  const env = (...commands: string[]) => ({
    FAUX_SCRIPT: "installing",
    COMMANDS: JSON.stringify(commands),
    INSPECT_FROM: registry.url,
    INSPECT_ANSWER: typeof answer === "string" ? answer : JSON.stringify(answer),
    BUN_CONFIG_REGISTRY: registry.url,
    BUN_INSTALL_CACHE_DIR: join(project.root, "cache"),
    npm_config_registry: registry.url,
    npm_config_cache: join(project.root, "cache"),
  });
  const installed = (name: string) => Bun.file(join(project.folder, "node_modules", name, "package.json")).exists();
  async function piped(args: string[], ...commands: string[]) {
    const child = Bun.spawn([...project.command, ...args], {
      cwd: project.folder,
      env: { ...project.env("installing"), ...env(...commands) },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    return finished(child);
  }
  return {
    piped,
    project,
    registry,
    env,
    installed,
    async remove() {
      await registry.stop();
      await project.remove();
    },
  };
}
