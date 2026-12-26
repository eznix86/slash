export const documents = {
  headings: "# Title\n\nSome **bold**, *italic*, ~~gone~~ and `code` text.\n\n## Second\n\nMore text under it.",
  lists: "Steps:\n\n- first item\n- second item with `code`\n  - nested item\n\n1. one\n2. two\n\n- [x] done",
  table: "| a | b |\n|---|---|\n| 1 | 2 |\n| a much longer cell than the header | 3 |\n\nAfter the table.",
  code: 'Run this:\n\n```ts\nconst answer = 42;\nconsole.log(`the answer is ${answer}`, "and a very long line that wraps");\n```\n\nDone.',
  wide: "漢字かな交じり文は幅が広いです。漢字かな交じり文は幅が広いです。\n\nRockets 🚀🚀🚀 and a family 👨‍👩‍👧 with flags 🇫🇷 in [a link](https://example.com/path) here.",
  long: Array.from(
    { length: 30 },
    (_, index) => `Paragraph ${index} with **bold** words and enough text to wrap once.`,
  ).join("\n\n"),
};
