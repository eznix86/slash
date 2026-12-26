type Feature = {
  title: string;
  text: string;
  example: string;
  links: [label: string, page: string][];
};

export const FEATURES = [
  {
    title: "Type / in any folder",
    text: "One prompt is one run. slash answers, saves the session and gives you the shell back. The next / in that folder goes on with it.",
    example: "/ explain this project\ngit diff | / review this change",
    links: [["Working with slash", "working"]],
  },
  {
    title: "Steer it, or send it away",
    text: "Press / while it works to add a message. Press Ctrl+B to send the run to the background.",
    example: "/ -b run the slow test suite and fix it\n/ tasks",
    links: [
      ["Steer a run", "working#steer-a-run"],
      ["Background runs", "background-runs"],
    ],
  },
  {
    title: "It asks first, and you can undo",
    text: "slash asks before a risky action. / undo puts back the files of the last run. The question guards against mistakes, not against an attack.",
    example:
      "● Run this? pushes to a remote\n  git push --force origin main\ny once · a always in this session: git push --force origin main · n no",
    links: [
      ["Risky actions", "questions"],
      ["What undo covers", "undo#what-is-covered"],
    ],
  },
  {
    title: "Your servers, over SSH",
    text: "Add a machine and the agent can work there. Mark it as production, and slash asks before it changes anything there.",
    example: "/ machines add ada@web1.example.com\n/ machines",
    links: [
      ["Machines", "machines"],
      ["Production", "production"],
    ],
  },
  {
    title: "Schedules and terminals",
    text: "In a chat, ask for something at certain times. The agent can also open a real terminal for a REPL or a debugger. Schedules run only while the chat is open or in the background.",
    example: "/ -i\n› every morning at 9 check the build",
    links: [
      ["Schedules", "schedules"],
      ["Terminals", "terminals"],
    ],
  },
  {
    title: "Your provider, or Ollama",
    text: "Sign in with a subscription or paste an API key. With Ollama, the models run on your own computer or server.",
    example: "/ providers",
    links: [["Providers and login", "providers"]],
  },
  {
    title: "Sessions that name themselves",
    text: "Each folder keeps its own sessions. The agent names one when it is clear what the conversation is about.",
    example: "● Named the session · fix the login\n\n/ sessions",
    links: [["Sessions", "sessions"]],
  },
] satisfies Feature[];
