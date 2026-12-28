import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdtemp, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeRules, type RuleChange } from "~/sandbox/rule-edit.ts";

let folder: string;
beforeEach(async () => (folder = await mkdtemp(join(tmpdir(), "slash-rule-edit-"))));
afterEach(() => rm(folder, { recursive: true, force: true }));

const file = () => join(folder, "sandbox.json");
const add = (list: RuleChange["list"], written: string): RuleChange => ({ kind: "add", path: file(), list, written });
const remove = (list: RuleChange["list"], written: string): RuleChange => ({
  ...add(list, written),
  kind: "remove",
});

async function changed(before: string | undefined, ...changes: RuleChange[]) {
  if (before !== undefined) await Bun.write(file(), before);
  await changeRules(folder, changes);
  return Bun.file(file()).text();
}

const WRITTEN = `{
    "files": { "hide": ["/srv/a"] },
    "sites": {
        "deny": ["x.test"],
        "allow": [
            "a.test",
            "b.test"
        ]
    }
}
`;

test("a rule goes into its list, and the rest of the file stays as the person wrote it", async () => {
  expect(await changed(WRITTEN, add("allow", "c.test"))).toBe(
    WRITTEN.replace('"b.test"', '"b.test",\n            "c.test"'),
  );
});

test.each([
  ["a.test", '"a.test",\n            "b.test"', '"b.test"'],
  ["b.test", '"a.test",\n            "b.test"', '"a.test"'],
])("removing %s takes only that entry", async (written, both, left) => {
  expect(await changed(WRITTEN, remove("allow", written))).toBe(WRITTEN.replace(both, left));
});

test("removing the only entry leaves an empty list", async () => {
  expect(await changed(WRITTEN, remove("hide", "/srv/a"))).toBe(WRITTEN.replace('["/srv/a"]', "[]"));
});

test.each([
  [undefined, { files: { write: ["/srv/w"] } }],
  ["{}\n", { files: { write: ["/srv/w"] } }],
  ['{"files":{}}', { files: { write: ["/srv/w"] } }],
  ['{"files":{"write":[]}}', { files: { write: ["/srv/w"] } }],
  ['{"sites":{"allow":["a.test"]}}', { sites: { allow: ["a.test"] }, files: { write: ["/srv/w"] } }],
  ['{"files":{"write":["/srv/w"]}}', { files: { write: ["/srv/w"] } }],
])("a list or group that is missing in %p is made", async (before, after) => {
  expect(JSON.parse(await changed(before, add("write", "/srv/w")))).toEqual(after);
});

test("a damaged file is not changed, nor is another one in the same change", async () => {
  const other = join(folder, "other.json");
  await Bun.write(other, "{");
  const moved = changed('{"files":{}}', add("write", "/srv/w"), { ...add("write", "/srv/w"), path: other });
  await expect(moved).rejects.toThrow("not valid JSON");
  expect(await Bun.file(file()).text()).toBe('{"files":{}}');
});

test("a linked file stays a link, and keeps its mode", async () => {
  const kept = join(folder, "kept.json");
  await Bun.write(kept, "{}");
  await chmod(kept, 0o640);
  await symlink(kept, file());
  await changeRules(folder, [add("allow", "a.test")]);
  expect(await Bun.file(kept).text()).toContain("a.test");
  expect((await stat(kept)).mode & 0o777).toBe(0o640);
});

test("two processes that write at once lose nothing", async () => {
  const script = `import { changeRules } from "~/sandbox/rule-edit.ts";
    const [folder, path, name] = process.argv.slice(1);
    for (let at = 0; at < 15; at++) await changeRules(folder, [{ kind: "add", path, list: "allow", written: name + at + ".test" }]);`;
  const writer = (name: string) =>
    Bun.spawn([process.execPath, "-e", script, folder, file(), name], { cwd: import.meta.dir, stderr: "inherit" })
      .exited;
  expect(await Promise.all([writer("a"), writer("b")])).toEqual([0, 0]);
  expect(JSON.parse(await Bun.file(file()).text()).sites.allow).toHaveLength(30);
});
