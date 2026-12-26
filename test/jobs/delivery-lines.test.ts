import { expect, test } from "bun:test";
import { deliveryLines } from "~/commands/tasks/delivery-lines.ts";

const nothing = { folder: "/app", changed: [], conflicts: [], left: [] };

test("nothing changed gives no line", () => {
  expect(deliveryLines(nothing)).toEqual([]);
});

test("changed files are one line with at most five of them", () => {
  const changed = ["a", "b", "c", "d", "e", "f", "g"].map((path) => ({ path, added: 3, removed: 1 }));
  expect(deliveryLines({ ...nothing, changed })).toEqual([
    "changed  a +3 -1 · b +3 -1 · c +3 -1 · d +3 -1 · e +3 -1 · and 2 more · in /app",
  ]);
});

test("a conflict says whose version stays and where the job's version is", () => {
  expect(deliveryLines({ ...nothing, conflicts: ["README.md"], copy: "/copy/app" })).toEqual([
    "conflict  README.md, your version stays · the job's version is in /copy/app",
  ]);
});

test("a job that delivered nothing but has changes says where they are", () => {
  expect(deliveryLines({ ...nothing, copy: "/copy/app" })).toEqual(["changes are in /copy/app"]);
});
