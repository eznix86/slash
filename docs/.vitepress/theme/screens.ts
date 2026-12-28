export type Tone = "dim" | "typed" | "added" | "removed" | "warning" | "pressed";
export type Part = string | [tone: Tone, text: string];
type Line = Part[];

export type Screen = {
  id: string;
  name: string;
  about: string;
  page: string;
  lines: Line[];
};

const BLANK: Line = [];
const PROMPT: Line = [["dim", "$ "]];
const typed = (text: string): Line => [...PROMPT, ["typed", text]];

export const SCREENS: Screen[] = [
  {
    id: "tasks",
    name: "Background tasks",
    about: "Each task works in its own copy of your project.",
    page: "background-runs",
    lines: [
      typed("/ -b move the tests to the new date parser"),
      ["Task 4 works in its own copy of the project: move the tests to the new date parser"],
      BLANK,
      typed("/ -b find out why the build is slow"),
      ["Task 5 works in its own copy of the project: find out why the build is slow"],
      BLANK,
      typed('git commit -m "add the cart total"'),
      BLANK,
      typed("/ tasks"),
      ["› 5  find out why the build is slow             running 3m · ~/code/app"],
      ["  4  move the tests to the new date parser      finished 14:20 · ~/code/app"],
      BLANK,
      [
        ["dim", "changed  "],
        "test/date.test.ts ",
        ["added", "+38"],
        " ",
        ["removed", "-51"],
        ["dim", " · "],
        "test/cart.test.ts ",
        ["added", "+4"],
        " ",
        ["removed", "-4"],
        ["dim", " · in ~/code/app"],
      ],
      BLANK,
      PROMPT,
    ],
  },
  {
    id: "ask",
    name: "Ask and fix",
    about: "Ask first. Fix it when you agree. Undo it if you change your mind.",
    page: "working",
    lines: [
      typed("/ why does the login accept everybody"),
      BLANK,
      ["● Ran a command, read a file ", ["dim", "✓"]],
      [["dim", "├ "], "Ran grep -rn checkPassword src"],
      [["dim", "└ "], "Read src/auth.ts"],
      BLANK,
      ["The password check is never awaited, so it always counts as true."],
      BLANK,
      typed("/ fix it"),
      BLANK,
      ["● Edited src/auth.ts ", ["added", "+1"], " ", ["removed", "-1"]],
      [
        ["dim", "│ 12 "],
        ["removed", "- if (checkPassword(user, password)) {"],
      ],
      [
        ["dim", "│ 12 "],
        ["added", "+ if (await checkPassword(user, password)) {"],
      ],
      BLANK,
      ["Fixed. A wrong password is refused now."],
      BLANK,
      ["● src/auth.ts changed ", ["added", "+1"], " ", ["removed", "-1"], ["dim", " · / undo takes it back"]],
      BLANK,
      PROMPT,
    ],
  },
  {
    id: "server",
    name: "Give it a computer",
    about: "It works over SSH, and asks before it changes production.",
    page: "machines",
    lines: [
      typed("/ web1 is out of disk space, find out why and fix it"),
      BLANK,
      ["● Ran commands ", ["dim", "✓"]],
      [["dim", "├ "], "Ran on web1 · df -h", ["dim", " · haiku-5-5: safe"]],
      [["dim", "├ "], "Ran on web1 · du -xhd1 /var", ["dim", " · haiku-5-5: safe"]],
      [["dim", "└ "], "Ran on web1 · journalctl --disk-usage", ["dim", " · haiku-5-5: safe"]],
      BLANK,
      [["warning", "⚠"], " Run this on web1?  ", ["warning", "production"]],
      BLANK,
      ["  journalctl --vacuum-size=200M"],
      BLANK,
      ["  The model haiku-5-5 says: \"It deletes old logs.\""],
      BLANK,
      [["pressed", "y"], " once ", ["dim", "· "], ["removed", "n"], " no"],
      BLANK,
      ["● Ran on web1 · journalctl --vacuum-size=200M ", ["dim", "✓"]],
      BLANK,
      ["The disk was full of system logs. It is at 38% now. "],
      BLANK,
      PROMPT,
    ],
  },
];
