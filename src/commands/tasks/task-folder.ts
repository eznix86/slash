import { realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { underHome } from "~/config/home.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { showCopyAsProject } from "~/console/tool-paths.ts";
import { copyDirectory } from "~/jobs/copies.ts";
import { projectOf } from "~/jobs/plan.ts";
import type { TaskRecord } from "~/tasks/record.ts";

export async function showAsProject(home: string, { copy, folder }: TaskRecord) {
  if (copy === undefined) return;
  const project = await projectOf(folder);
  showCopyAsProject(join(copyDirectory(realpathSync(home), copy), basename(project)), project);
}

export function enterFolder({ id, folder }: TaskRecord) {
  try {
    process.chdir(folder);
  } catch {
    throw new Error(`The folder of task ${id} is gone: ${underHome(folder)}. See ${COMMAND_NAME} tasks read ${id}.`);
  }
}
