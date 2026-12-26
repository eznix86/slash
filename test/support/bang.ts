import { expect } from "bun:test";
import { join } from "node:path";
import { isAlive, until } from "~test/support/background.ts";
import { project, start } from "~test/support/steering-run.ts";

export const read = (file: string) => Bun.file(join(project.folder, file)).text();

export const lingering = (file: string) =>
  `echo $$ > ${file}; sleep 30 & echo $! >> ${file}; while [ $SECONDS -lt 30 ]; do sleep 0.05; done`;

export async function started(file: string) {
  return until(async () => {
    const pids = (await read(file).catch(() => "")).split("\n").filter(Boolean).map(Number);
    return pids.length === 2 ? pids : undefined;
  });
}

export async function allGone(pids: number[]) {
  await until(() => !pids.some(isAlive) || undefined);
}

export async function shown(run: ReturnType<typeof start>, part: string) {
  await until(() => run.display().includes(part) || undefined);
}

export async function atThePrompt(run: ReturnType<typeof start>, times: number) {
  await until(
    () =>
      run
        .display()
        .split("\n")
        .filter((line) => line.includes(" CPU")).length >= times || undefined,
  );
  await until(() => run.display().trimEnd().endsWith("› Ask anything") || undefined);
}

export async function heard(args = ["what"]) {
  const { stdout, exitCode } = await project.run("heard", args);
  expect(exitCode).toBe(0);
  return (JSON.parse(stdout) as { users: unknown[] }).users.map((content) =>
    typeof content === "string" ? content : (content as { text: string }[]).map(({ text }) => text).join(""),
  );
}
