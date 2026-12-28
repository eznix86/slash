import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { openJobCopy } from "~/jobs/job-copy.ts";
import { planJob } from "~/jobs/plan.ts";
import { undoStore } from "~/undo/history.ts";
import { git, useRepository } from "~test/jobs/project.ts";

const { home, folder, write, read, repository } = useRepository();

test("a hidden place that git does not track is not cloned into the copy of a job", async () => {
  await repository({ "kept/tracked": "one\n" });
  await write({ "private/token": "made-up\n", "kept/untracked": "made-up\n" });
  const plan = await planJob({ folder: folder(), home: home(), isGlobal: false });
  if (plan.kind !== "copy") throw new Error("No copy");
  const hidden = [join(folder(), "private"), join(folder(), "kept/untracked")];
  await openJobCopy({ home: home(), plan, signal: new AbortController().signal, hidden });
  expect(existsSync(join(plan.copy, "private"))).toBe(false);
  expect(existsSync(join(plan.copy, "kept/tracked"))).toBe(true);
  expect(existsSync(join(folder(), "private/token"))).toBe(true);
});

async function copied(hidden: string[]) {
  const plan = await planJob({ folder: folder(), home: home(), isGlobal: false });
  if (plan.kind !== "copy") throw new Error("No copy");
  const copy = await openJobCopy({ home: home(), plan, signal: new AbortController().signal, hidden });
  const run = { id: "job-x", folder: plan.original, session: "s", title: "t", startedAt: 0 };
  const deliver = () =>
    copy.deliver({ undo: undoStore(join(home(), "sessions")), run, branch: "slash/task-1", mayAsk: false });
  return { inCopy: plan.copy, deliver };
}

test("a hidden file that git tracks is left out of a copy, and a commit there keeps it", async () => {
  await repository({ "private/token": "made-up\n", kept: "one\n" });
  const before = git(folder(), "ls-files", "--stage");
  const { inCopy, deliver } = await copied([join(folder(), "private")]);
  expect(existsSync(join(inCopy, "private"))).toBe(false);
  expect(git(inCopy, "status", "--porcelain")).toBe("");
  await write({ kept: "two\n" }, inCopy);
  git(inCopy, "commit", "--quiet", "-am", "work");
  expect(git(inCopy, "show", "--name-status", "--format=", "HEAD")).toBe("M\tkept");
  await deliver();
  expect(await read("private/token")).toBe("made-up\n");
  expect(git(folder(), "ls-files", "--stage")).toBe(before);
});

test("a delivery writes nothing into a hidden place of the project", async () => {
  await repository({ kept: "one\n" });
  const { inCopy, deliver } = await copied([join(folder(), "private"), join(folder(), "Alone")]);
  await write({ "private/made": "new\n", Alone: "new\n", kept: "two\n" }, inCopy);
  const { delivery } = await deliver();
  expect(existsSync(join(folder(), "private/made"))).toBe(false);
  expect(existsSync(join(folder(), "Alone"))).toBe(false);
  expect(await read("kept")).toBe("two\n");
  expect(delivery.conflicts.toSorted()).toEqual(["Alone", "private/made"]);
});
