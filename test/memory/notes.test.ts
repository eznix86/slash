import { expect, test } from "bun:test";
import { applied, type Change, forInstructions, LIMIT, notesIn } from "~/memory/notes.ts";

const DAY = "2026-12-25";
const after = (file: string, ...changes: Change[]) =>
  changes.reduce((text, change) => applied(text, change, DAY), file);
const add = (text: string): Change => ({ kind: "add", text });
const byHand = `# Testing

Tests run with bun test
  never with vitest
* Deploys happen on fridays (2026-01-02)

---
1. The port is 8080
`;

test("a note is written on one line with the day", () => {
  expect(after("", add("  Tests run\nwith bun test "))).toBe("- Tests run with bun test (2026-12-25)\n");
  expect(after("", add("Use bun (2026-12-25)"))).toBe("- Use bun (2026-12-25)\n");
});

test("lines written by hand are read as notes, and headings and rules are not", () => {
  expect(notesIn(byHand).map(({ text, date }) => [text, date])).toEqual([
    ["Tests run with bun test never with vitest", undefined],
    ["Deploys happen on fridays", "2026-01-02"],
    ["The port is 8080", undefined],
  ]);
});

test("a change keeps every other line as it was", () => {
  const changed = after(byHand, {
    kind: "change",
    old: "- deploys happen on Fridays",
    text: "Deploys happen on Monday",
  });
  expect(changed).toBe(
    byHand.replace("* Deploys happen on fridays (2026-01-02)", "- Deploys happen on Monday (2026-12-25)"),
  );
  expect(after(byHand, { kind: "remove", old: "Tests run with bun test never with vitest" })).toBe(
    byHand.replace("Tests run with bun test\n  never with vitest\n", ""),
  );
  expect(after("a\r\nb\r\n", add("c"))).toBe("a\r\nb\r\n- c (2026-12-25)\r\n");
});

test("the same change made twice changes nothing more", () => {
  const change: Change = { kind: "change", old: "The port is 8080", text: "The port is 9090" };
  const once = after(byHand, add("new fact"), change);
  expect(after(once, add("New fact"), change)).toBe(once);
});

test("a changed note that equals another one joins it", () => {
  const two = after("", add("one"), add("two"));
  expect(after(two, { kind: "change", old: "two", text: "one" })).toBe("- one (2026-12-25)\n");
});

test("a note that is not there is named with the notes that are", () => {
  expect(() => after(byHand, { kind: "remove", old: "nothing" })).toThrow(/There is no such note.*\n# Testing/);
  expect(() => after("", add(" \n "))).toThrow("A note needs text");
});

test("a full file refuses a new note and still lets notes get shorter", () => {
  const full = `- ${"word ".repeat(LIMIT / 5 - 5)}\n- short\n`;
  expect(() => after(full, add("more"))).toThrow(/are full[\s\S]*Merge or remove[\s\S]*- short/);
  expect(after(full, { kind: "remove", old: "short" })).not.toContain("short");
});

test("a file made longer by hand is cut at a line for the instructions, with a line that says so", () => {
  const long = Array.from({ length: 900 }, (_, index) => `- note ${index}`).join("\n");
  const shown = forInstructions(long)!;
  expect(shown.length).toBeLessThan(LIMIT + 200);
  expect(shown).toMatch(/- note \d+\n\(This file is longer than 8000 characters: the rest is left out\.\)$/);
  expect(forInstructions(" \n")).toBeUndefined();
});

const secrets = [
  "Publish with npm_abcdefghij1234567890ABCDEFGHIJ123456",
  "The key is sk-ant-api03-abcdefghij1234567890",
  "Push with ghp_abcdefghij1234567890ABCDEFGHIJ123456",
  "AWS id AKIAIOSFODNN7EXAMPLE",
  "the password is hunter2!",
  "DB_PASSWORD=swordfish",
  "api_key: 9f8a7b6c5d4e",
  "Connect with postgres://app:s3cret@db.local/app",
  "Header is Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln",
  "Use Zm9vYmFyMTIzNDU2Nzg5MEFCQ0RFRmdoaWprbG1u for it",
  "-----BEGIN OPENSSH PRIVATE KEY-----",
];

const harmless = [
  "Set max_tokens=200000 for long answers",
  "Max tokens: 128000",
  "Set npm_config_legacy_peer_deps for the install",
  "The token is accessToken in localStorage",
  "The database secret: app/db-creds-v2",
  "The token is read from the env var API_TOKEN",
  "Passwords are kept in ~/.config/app/secret.json",
  "API_KEY=$STRIPE_KEY comes from the shell",
  "The secret: never commit .env",
  "Fixed in commit 0f3a9c1b2d4e5f60718293a4b5c6d7e8f9012345",
  "Run TestUserAuthenticationFlowHandler first, in src/auth/credentials.ts",
  "Token counts over 8000 need compaction",
];

test("text that looks like a password, key or token is refused", () => {
  for (const text of secrets) expect(() => after("", add(text)), text).toThrow("memory never keeps those");
  for (const text of harmless) expect(after("", add(text)), text).toContain(text);
});

test("a date that is not today is part of the note", () => {
  const saved = after("", add("The contract ends on (2027-01-15)"));
  expect(saved).toBe("- The contract ends on (2027-01-15) (2026-12-25)\n");
  expect(after(saved, add("The contract ends on (2028-01-15)"))).toContain("(2028-01-15) (2026-12-25)");
  expect(after(saved, { kind: "remove", old: "- The contract ends on (2027-01-15) (2026-12-25)" })).toBe("");
  expect(after(saved, { kind: "remove", old: "The contract ends on (2027-01-15)" })).toBe("");
});

test("a note that starts like a list number can be removed", () => {
  const read = notesIn("- 1) do x\n")[0]!.text;
  expect(after("- 1) do x\n", { kind: "remove", old: read })).toBe("");
});

test("of two notes that differ in case the named one goes", () => {
  expect(after("- Foo\n- foo\n", { kind: "remove", old: "foo" })).toBe("- Foo\n");
});

test("each line keeps its ending and the byte order mark stays", () => {
  expect(after("\ufeffa\r\nb\nc\r\n", { kind: "change", old: "b", text: "B" })).toBe(
    "\ufeffa\r\n- B (2026-12-25)\nc\r\n",
  );
  expect(after("\ufeff- a\n", { kind: "remove", old: "a" })).toBe("\ufeff");
  expect(after("a\r\nb", add("c"))).toBe("a\r\nb\r\n- c (2026-12-25)\r\n");
});
