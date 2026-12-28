import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { killIfAlive } from "~test/support/background.ts";
import type { createProject } from "~test/support/project.ts";
import { emulateScreen } from "~test/support/screen.ts";

type Project = Awaited<ReturnType<typeof createProject>>;

const WIDE = { columns: 120, rows: 40 };
const LONG_RUN_MS = 15_000;

const AS_A_JOB = ["perl", join(import.meta.dir, "as-a-job.pl")];

const ASKS_BACKGROUND = "\x1b]11;?\x07\x1b[c";
export const ATTRIBUTES = "\x1b[?62;22c";

export const background = (hex: "0000" | "ffff") => `\x1b]11;rgb:${hex}/${hex}/${hex}\x07`;

export function startInTerminal(
  project: Project,
  args: string[],
  env: Record<string, string> = {},
  size = WIDE,
  onAsked = (type: (keys: string) => void): void => type(ATTRIBUTES),
) {
  let screen = "";
  let answered = 0;
  const decoder = new TextDecoder();
  const isShell = ["bash", "sh"].includes(project.command[0]!);
  const isJob = !isShell && env.JOB_CONTROL !== "off";
  const spawned = Bun.spawn([...(isJob ? AS_A_JOB : []), ...project.command, ...args], {
    cwd: project.folder,
    env: { ...project.env("report"), TERM: "xterm-256color", ...env },
    terminal: {
      cols: size.columns,
      rows: size.rows,
      data: (terminal, chunk) => {
        screen += decoder.decode(chunk, { stream: true });
        for (const asked = screen.split(ASKS_BACKGROUND).length - 1; answered < asked; answered++) {
          onAsked((keys) => void (terminal.closed || terminal.write(keys)));
        }
      },
    },
  });
  const child = isJob ? asTheProgram(spawned) : spawned;
  const longRun = setTimeout(() => {
    console.error(`Still running: ${args.join(" ")}\n${JSON.stringify(screen.slice(-3000))}`);
  }, LONG_RUN_MS);
  longRun.unref();
  void spawned.exited.then(() => clearTimeout(longRun));
  return {
    child,
    type: (keys: string) => child.terminal!.write(keys),
    async killWithItsHost() {
      for (const host of hostsOf(project)) killIfAlive(host);
      child.kill("SIGKILL");
      await child.exited;
    },
    screen: () => Bun.stripANSI(screen),
    raw: () => screen,
    display() {
      const emulator = emulateScreen(size);
      emulator.write(screen.replaceAll("\r\n", "\n"));
      return emulator.text();
    },
    async writes(escape: string, from: number) {
      while (!screen.slice(from).includes(escape)) {
        if (child.exitCode !== null) throw new Error(`Exited before ${JSON.stringify(escape)}`);
        await Bun.sleep(20);
      }
    },
    async shows(expected: string, times = 1) {
      while (Bun.stripANSI(screen).split(expected).length <= times) {
        if (child.exitCode !== null) throw new Error(`Exited before "${expected}": ${Bun.stripANSI(screen)}`);
        await Bun.sleep(20);
      }
    },
  };
}

function hostsOf({ home }: Project) {
  const file = join(home, "host-pids");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map(Number) : [];
}

function asTheProgram<Program extends Bun.Subprocess>(shell: Program) {
  return Object.create(shell, {
    exited: { get: () => shell.exited },
    exitCode: { get: () => shell.exitCode },
    signalCode: { get: () => shell.signalCode },
    terminal: { get: () => shell.terminal },
    kill: {
      value(signal: NodeJS.Signals) {
        const [program] = Bun.spawnSync(["pgrep", "-P", String(shell.pid)])
          .stdout.toString()
          .split("\n");
        if (program) killIfAlive(Number(program), signal);
        else shell.kill(signal);
      },
    },
  }) as Program;
}
