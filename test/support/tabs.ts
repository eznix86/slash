import { afterEach } from "bun:test";
import { join } from "node:path";
import { until } from "~test/support/background.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

export type Project = Awaited<ReturnType<typeof createProject>>;
export type Tab = Awaited<ReturnType<typeof openTab>>;

const PROGRAM = `"${process.execPath}" "${join(import.meta.dir, "faux-cli.ts")}"`;
const SHELL = ["bash", "--norc", "--noprofile", "-i"];

export async function openTab(project: Project, name: string, { columns = 100, env = {} } = {}) {
  const shell = startInTerminal({ ...project, command: SHELL }, [], { REX_BLOCK: name, ...env }, { columns, rows: 30 });
  let typed = 0;
  let from = 0;
  const since = () => Bun.stripANSI(shell.raw().slice(from));

  async function shows(part: string) {
    await until(() => since().includes(part) || undefined, 15_000).catch(() => {
      throw new Error(`Tab ${name} never showed ${JSON.stringify(part)}: ${JSON.stringify(since())}`);
    });
    return since();
  }

  function start(line: string) {
    from = shell.raw().length;
    const mark = ++typed;
    shell.type(`${line}; echo "left $?" ${mark}-$((0))\r`);
    return async () => {
      const screen = await shows(` ${mark}-0`);
      return { screen, exit: Number(/left (\d+) \d+-0/.exec(screen)![1]) };
    };
  }

  const run = (line: string) => start(line)();
  shell.type(`s() { ${PROGRAM} "$@"; }; PS1='$ '\r`);
  await run("true");
  return { ...shell, since, shows, start, run };
}

export function useTabs() {
  const projects: Project[] = [];
  const tabs: Tab[] = [];
  afterEach(async () => {
    for (const tab of tabs.splice(0)) tab.child.kill("SIGKILL");
    for (const project of projects.splice(0)) await project.remove();
  });
  return {
    async project() {
      const project = await createProject();
      projects.push(project);
      return project;
    },
    async tab(project: Project, name: string, options?: Parameters<typeof openTab>[2]) {
      const tab = await openTab(project, name, options);
      tabs.push(tab);
      return tab;
    },
  };
}
