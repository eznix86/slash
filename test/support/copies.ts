import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { copiesDirectory, isCopyName } from "~/jobs/copies.ts";

type Project = { home: string; folder: string };

export function copiesOf({ home, folder }: Project) {
  const directory = copiesDirectory(home);
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter(isCopyName)
    .map((name) => join(directory, name, basename(folder)))
    .filter((copy) => existsSync(copy));
}

export const inAnyFolder = (project: Project, file: string) =>
  [project.folder, ...copiesOf(project)].map((folder) => join(folder, file)).find((path) => existsSync(path));

async function copyingIsDone({ home }: Project) {
  const directory = copiesDirectory(home);
  if (!existsSync(directory)) return;
  const names = () => readdirSync(directory).filter(isCopyName);
  const deadline = performance.now() + 8000;
  while (names().some((name) => !existsSync(join(directory, name, "_job", "git", "HEAD")))) {
    if (performance.now() > deadline) throw new Error("The copy was not finished");
    await Bun.sleep(10);
  }
}

export async function writeInEveryFolder(project: Project, file: string, content = "") {
  await copyingIsDone(project);
  await Promise.all([project.folder, ...copiesOf(project)].map((folder) => Bun.write(join(folder, file), content)));
}
