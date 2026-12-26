import { underHome } from "~/config/home.ts";
import type { TaskRecord } from "~/tasks/record.ts";

export function enterFolder({ id, folder }: TaskRecord) {
  try {
    process.chdir(folder);
  } catch {
    throw new Error(`The folder of task ${id} is gone: ${underHome(folder)}`);
  }
}
