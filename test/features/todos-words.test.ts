import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { openTodoList } from "~/todos/store.ts";
import { createProject } from "~test/support/project.ts";

setDefaultTimeout(20_000);
let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

test("add, done and remove work from a script, and the list is plain there", async () => {
  expect((await project.run("report", ["todos", "add", "write", "the docs"])).exitCode).toBe(0);
  await project.run("report", ["t", "add", "ship"]);
  await project.run("report", ["todo", "done", "1"]);
  expect((await project.run("report", ["todos"])).stdout).toBe("1\tdone\twrite the docs\n2\topen\tship\n");
  await project.run("report", ["todos", "remove", "1"]);
  expect((await project.run("report", ["t"])).stdout).toBe("2\topen\tship\n");
  const missing = await project.run("report", ["todos", "remove", "7"]);
  expect(missing.stderr).toBe("/: There is no todo 7. See / todos.\n");
  expect(missing.exitCode).toBe(1);
});

test("the global list is apart from the folder's list", async () => {
  await project.run("report", ["g", "todos", "add", "everywhere"]);
  expect((await project.run("report", ["g", "todos"])).stdout).toBe("1\topen\teverywhere\n");
  expect((await project.run("report", ["todos"])).stdout).toBe("No todos yet\n");
  expect((await openTodoList(join(project.home, "_global")).load()).items).toHaveLength(1);
});

test("other text after todos is a prompt", async () => {
  for (const words of [
    ["todos", "are", "missing"],
    ["todos", "done", "with", "it"],
    ["todos", "add"],
    ["new", "todos"],
  ]) {
    expect((await project.run("report", words)).stdout).toContain(words.join(" ").replace("new ", ""));
  }
});
