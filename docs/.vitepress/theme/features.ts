type Feature = {
  title: string;
  text: string;
  example: string;
  links: [label: string, page: string][];
};

export const FEATURES = [
  {
    title: "Your servers, over SSH",
    text: "Add a machine and the agent runs commands and edits files there. Nothing to install on it. Mark it as production, and slash asks before it changes anything there.",
    example: "/ machines add ada@web1.example.com\n/ why is the disk of web1 full",
    links: [
      ["Machines", "machines"],
      ["Production", "production"],
    ],
  },
  {
    title: "Undo a whole run",
    text: "/ undo puts back the files of the last run, and each further one goes one run back. Changes made by shell commands count too. A file that you changed since is left alone.",
    example:
      "Undo the last run · 2 min ago · fix the login test\n  changed  src/auth.ts  +3 -1\n  created  src/token.ts  +20\n  changed  README.md  changed since, left alone",
    links: [
      ["What undo covers", "undo#what-is-covered"],
      ["Risky actions", "questions"],
    ],
  },
  {
    title: "Real terminals",
    text: "The agent can drive a REPL, a debugger or an installer that asks questions. You can step into the same terminal, type, and leave it running.",
    example: "● Opened a terminal t1 · python3\n● Typed in t1 · print(1+1)\n● Closed t1 · exit 0",
    links: [["Terminals", "terminals"]],
  },
  {
    title: "Close the terminal, keep the run",
    text: "Start a run in the background, or press Ctrl+B to send one there. Open it later from any folder, see what it did and go on with it.",
    example: "/ -b run the slow test suite and fix it\n/ tasks",
    links: [["Background runs", "background-runs"]],
  },
  {
    title: "It stays in your shell",
    text: "One prompt is one run, then you have your shell back. It reads from a pipe and writes the answer to one, so it works in scripts.",
    example: "git diff | / review this change",
    links: [["Pipes and scripts", "working#pipes-and-scripts"]],
  },
] satisfies Feature[];
