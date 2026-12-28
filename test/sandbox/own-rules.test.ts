import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readOwnRules } from "~/sandbox/own-rules.ts";

let folder: string;
beforeEach(async () => (folder = await mkdtemp(join(tmpdir(), "slash-own-rules-"))));
afterEach(() => rm(folder, { recursive: true, force: true }));

const files = () => [join(folder, "all.json"), join(folder, "one.json")];

async function read(text: string) {
  await Bun.write(files()[1]!, text);
  return readOwnRules(files(), "/made/home");
}

test("the lists of both files are added together, and ~/ is the home folder", async () => {
  await Bun.write(files()[0]!, '{"sites":{"allow":["a.test"],"deny":["*"]},"files":{"write":["/srv/shared/"]}}');
  const found = await read('{"sites":{"allow":["b.test"]},"files":{"hide":["~/private"]}}');
  expect(found).toMatchObject({
    kind: "read",
    allow: [{ value: "a.test" }, { value: "b.test" }],
    deny: [{ value: "*" }],
    write: [{ value: "/srv/shared" }],
    hide: [{ value: "/made/home/private", written: "~/private" }],
  });
});

test("without the files there is no rule", async () => {
  expect(await readOwnRules(files())).toEqual({ kind: "read", allow: [], deny: [], write: [], hide: [] });
});

test.each([
  ['{"sites":{"allow":["https://a.test"]}}', 'sites.allow has "https://a.test"'],
  ['{"sites":{"deny":["a.test:443"]}}', 'sites.deny has "a.test:443"'],
  ['{"sites":{"deny":["a.test/path"]}}', 'sites.deny has "a.test/path"'],
  ['{"sites":{"allow":["*"]}}', 'sites.allow has "*"'],
  ['{"sites":{"allow":["a.*.test"]}}', 'sites.allow has "a.*.test"'],
  ['{"files":{"hide":["private"]}}', 'files.hide has "private"'],
  ['{"files":{"hide":["~/*.pem"]}}', 'files.hide has "~/*.pem"'],
  ['{"files":{"write":["/srv/a/../b"]}}', 'files.write has "/srv/a/../b"'],
  ['{"files":{"hidden":[]}}', 'files has the unknown key "hidden"'],
  ['{"site":{}}', 'the file has the unknown key "site"'],
  ['{"files":{"hide":"~/private"}}', "files.hide must be a list"],
  ['{"files":[]}', "files must be an object"],
  ['{"files":{"hide":["~/a"]},}', "it is not valid JSON"],
  ["", "it is not valid JSON"],
  ['{"files":{"hide":["/a"],"hide":[]}}', 'the key "hide" is there twice'],
  ['{"sites":{"deny":["a.test"]},"sites":{}}', 'the key "sites" is there twice'],
  ['{"files":{"hide":["/a"],"h\\u0069de":[]}}', 'the key "hide" is there twice'],
  ['{"files":null}', "files must be an object"],
  ['{"sites":{"deny":null}}', "sites.deny must be a list"],
])("%s is refused, with the file and the entry", async (text, wrong) => {
  const found = await read(text);
  expect(found).toMatchObject({ kind: "broken" });
  expect(found.kind === "broken" && found.say).toContain(`one.json: ${wrong}`);
});

test("a link to a file that is gone, or a folder in its place, is not taken as no rule", async () => {
  await symlink(join(folder, "gone"), files()[0]!);
  expect((await readOwnRules(files())).kind).toBe("broken");
  await rm(files()[0]!);
  await mkdir(files()[0]!);
  expect((await readOwnRules(files())).kind).toBe("broken");
});

test("an IP address is a valid entry", async () => {
  const found = await read('{"sites":{"deny":["127.1","[::1]","2001:db8::1","bücher.example"]}}');
  expect(found).toMatchObject({
    deny: [{ value: "127.0.0.1" }, { value: "::1" }, { value: "2001:db8::1" }, { value: "xn--bcher-kva.example" }],
  });
});
