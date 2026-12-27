import { expect, test } from "bun:test";
import { join } from "node:path";
import { shortPath, showCopyAsProject } from "~/console/tool-paths.ts";

test("a path in the copy of a job reads as the same path of the project", () => {
  const copy = "/nowhere/_copies/aaaaaaaa/app";
  showCopyAsProject(copy, process.cwd());
  expect(shortPath(join(copy, "src/a.ts"))).toBe("src/a.ts");
  expect(shortPath("/nowhere/_copies/aaaaaaaa/other/a.ts")).toBe("/nowhere/_copies/aaaaaaaa/other/a.ts");
});
