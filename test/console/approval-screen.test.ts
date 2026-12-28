import { afterAll, beforeAll, expect, jest, test } from "bun:test";
import { sentMessage } from "~/console/prompts/message.ts";
import { createQuestionPanel } from "~/console/question-panel.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { joinRows, type Row, toRows } from "~/console/rendering/rows.ts";
import { createToolGroup, ranCall } from "~/console/components/tool-group.ts";
import type { Question } from "~/support/question.ts";

beforeAll(() => void jest.useFakeTimers());
afterAll(() => void jest.useRealTimers());

const colored = createPalette({});
const plain = createPalette({ NO_COLOR: "1" });
const WIDTHS = [80, 30];

type Approval = Extract<Question, { kind: "approval" }>;

const approval = (more: Partial<Approval> = {}): Approval => ({
  id: 1,
  kind: "approval",
  verb: "Run",
  reason: "It pushes to a remote.",
  subject: "git push origin main",
  covers: "git push origin main",
  exact: true,
  lasting: true,
  ...more,
});

type Shown = { columns: number; rows?: number; palette?: typeof plain };

function shown(question: Question, { columns, rows = 24, palette = plain }: Shown) {
  const panel = createQuestionPanel({ palette, repaint: () => {}, isTyping: () => false, windowRows: () => rows });
  panel.show([question], async () => {});
  jest.advanceTimersByTime(1000);
  return panel.rows(columns, rows - 3);
}

const texts = (rows: Row[]) => rows.map((row) => Bun.stripANSI(row.text).trimEnd());
const flat = (rows: Row[]) => joinRows(rows.map((row) => ({ ...row, text: Bun.stripANSI(row.text) })));
const spaced = (rows: Row[]) => flat(rows).replaceAll(/\s+/g, " ");

test.each([
  [{}, "⚠ Run this command?"],
  [{ machine: "web2" }, "⚠ Run this on web2?"],
  [{ machine: "web2", production: true }, "⚠ Run this on web2? production"],
  [{ terminal: "t1" }, "⚠ Run this in t1?"],
  [{ verb: "Write" }, "⚠ Write this file?"],
  [{ verb: "Edit", machine: "web2" }, "⚠ Edit this on web2?"],
  [{ verb: "Allow" }, "⚠ Allow this?"],
] satisfies [Partial<Approval>, string][])("the title of %j is %s", (more, title) => {
  for (const columns of WIDTHS) {
    const rows = shown(approval(more), { columns });
    const end = texts(rows).indexOf("");
    expect(spaced(rows.slice(0, end)).replaceAll(/\s+/g, " ")).toBe(title);
  }
});

test.each(WIDTHS)("at %i columns the warning sign and the word production use the warning color", (columns) => {
  const [first, second = ""] = shown(approval({ machine: "web2", production: true }), {
    columns,
    palette: colored,
  }).map((row) => row.text);
  const title = `${first}${second}`;
  expect(title).toContain(colored.warning("⚠"));
  expect(title).toContain(colored.warning("production"));
});

test.each(WIDTHS)("at %i columns the command stands alone and strong, apart from title and reason", (columns) => {
  const rows = shown(approval(), { columns, palette: colored });
  expect(texts(rows)).toEqual(
    [
      "⚠ Run this command?",
      "",
      "  git push origin main",
      "",
      "  It pushes to a remote.",
      "",
      "y once · a in this session ·" + (columns === 30 ? "" : " g everywhere · n no"),
      ...(columns === 30 ? ["g everywhere · n no"] : []),
    ].map((line) => line.replace(/ ·$/, "")),
  );
  expect(rows[2]!.text).toBe(colored.strong("  git push origin main"));
});

test.each(WIDTHS)("at %i columns each reason has its own line", (columns) => {
  const reason = "It pushes to a remote.\nIt runs with sudo.";
  const rows = texts(shown(approval({ reason }), { columns }));
  const first = rows.indexOf("  It pushes to a remote.");
  expect(rows[first + 1]).toBe("  It runs with sudo.");
});

test.each(WIDTHS)("at %i columns a wider rule is on its own dim line above the keys", (columns) => {
  const question = approval({ covers: "git push origin *", exact: undefined });
  const rows = shown(question, { columns, palette: colored });
  const rule = rows.findIndex((row) => Bun.stripANSI(row.text).startsWith("a and g allow: "));
  const keys = texts(rows).findIndex((line) => line.startsWith("y once"));
  expect(texts(rows.slice(rule, keys)).join("")).toContain("git push origin *");
  expect(rows[rule]!.text).toStartWith("\x1b[38;5;245m");
  expect(texts(rows)[rule - 1]).toBe("");
});

test("a rule that g cannot keep names a alone, and an exact command has no rule line", () => {
  const wider = approval({ covers: "git push", exact: undefined, lasting: undefined });
  expect(texts(shown(wider, { columns: 80 }))).toContain("a allows: git push");
  expect(flat(shown(approval(), { columns: 80 }))).not.toContain("allow");
});

test.each(WIDTHS)("at %i columns two commands stand apart, and a new line unlike a wrapped one", (columns) => {
  const long = "x".repeat(columns);
  const rows = texts(shown(approval({ subject: `echo one\n${long}\n\necho two` }), { columns }));
  expect(rows.slice(2, 7)).toEqual(["  echo one", `  ${long.slice(2)}`, "xx", "", "  echo two"]);
});

test.each(WIDTHS)("at %i columns a long command is exact and copies whole", (columns) => {
  const subject = `rm -rf "/data/my  dir" ${"a".repeat(90)}`;
  const rows = shown(approval({ subject }), { columns });
  expect(flat(rows)).toContain(`  ${subject}\n`);
});

test.each(WIDTHS)("at %i columns and 12 rows the question has no blank lines and fits", (columns) => {
  const question = approval({ machine: "web2", production: true, covers: "git push", exact: undefined });
  const rows = texts(shown(question, { columns, rows: 12 }));
  expect(rows).not.toContain("");
  expect(rows.length).toBeLessThanOrEqual(9);
  expect(rows[0]).toStartWith("⚠ Run this on web2?");
});

test("who asks is named under the title", () => {
  const rows = texts(shown(approval({ by: 'the subagent "docs"' }), { columns: 80 }));
  expect(rows[1]).toBe('  asked by the subagent "docs"');
});

test.each(WIDTHS)("at %i columns a form for a production machine is marked like an approval", (columns) => {
  const form: Question = {
    id: 1,
    kind: "choice",
    question: "Remove this machine?",
    choices: [{ label: "Remove it", explanation: "" }],
    several: false,
    form: [{ label: "Host", value: "alpha" }],
    production: true,
  };
  expect(spaced(shown(form, { columns }).slice(0, 2))).toContain("⚠ Remove this machine? production");
});

test.each(WIDTHS)("at %i columns a sent ! command is shown exactly", (columns) => {
  const command = `› ! ls  "/a  b" ${"z".repeat(90)}`;
  const rows = toRows(sentMessage(command.slice(2), plain), columns);
  expect(rows.slice(1).every((row) => row.continued)).toBe(true);
  expect(flat(rows)).toBe(command);
});

test.each(WIDTHS)("at %i columns the ! command that ran is shown exactly", (columns) => {
  const command = `ls  "/a  b" ${"z".repeat(90)}`;
  const ran = { id: "1", command, end: { kind: "exited", code: 0 }, milliseconds: 1, output: "" } as const;
  const group = createToolGroup(plain, { details: { shown: true } });
  group.record(ranCall(ran));
  expect(flat(group.block.rows(columns))).toBe(`● You ran ${command} · exit 0`);
});
