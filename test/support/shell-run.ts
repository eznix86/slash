import { afterEach, beforeEach } from "bun:test";
import { join } from "node:path";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

const fauxCli = join(import.meta.dir, "faux-cli.ts");
export const CLI = `"${process.execPath}" "${fauxCli}"`;
export const MODES = "stty -a | tr ' ' '\\n' | grep -x -e icanon -e -icanon -e echo -e -echo | tr '\\n' ' '";
export const COOKED = "icanon echo ";

export let project: Awaited<ReturnType<typeof createProject>>;

export function useShellProject() {
  beforeEach(async () => {
    project = await createProject();
  });
  afterEach(() => project.remove());
}

export function shell(script: string) {
  const command = ["bash", "--norc", "--noprofile", "-i"];
  return startInTerminal({ ...project, command }, [], { FAUX_SCRIPT: script, PS1: "$ " });
}

export function script(line: string, faux: string) {
  return startInTerminal({ ...project, command: ["sh", "-c", line] }, [], { FAUX_SCRIPT: faux });
}

export async function leave(run: ReturnType<typeof shell>) {
  run.type("exit\r");
  await run.child.exited;
}
