const page = (text: string, slug: string) => ({ text, slug });

const PAGES_0X = [
  {
    text: "getting started",
    items: [
      page("Quick start", "index"),
      page("Installation", "installation"),
      page("Providers and login", "providers"),
      page("Models and thinking", "models"),
      page("Give it a computer", "give-it-a-computer"),
      page("Requirements", "limits"),
    ],
  },
  {
    text: "using slash",
    items: [
      page("Working with slash", "working"),
      page("Read the output", "output"),
      page("Chat", "chat"),
      page("Sessions", "sessions"),
      page("slash asks first", "questions"),
      page("The judge model", "judge-model"),
      page("Packages and scripts", "inspect"),
      page("Sandbox", "sandbox"),
      page("Undo", "undo"),
      page("Your own commands (!)", "your-commands"),
      page("Todos", "todos"),
      page("Memory", "memory"),
    ],
  },
  {
    text: "doing more at once",
    items: [
      page("Background tasks", "background-runs"),
      page("What a job changes", "job-changes"),
      page("Parallel work in a chat", "background-work"),
      page("Subagents", "subagents"),
      page("Schedules", "schedules"),
      page("Notifications", "notifications"),
    ],
  },
  {
    text: "machines",
    items: [
      page("Machines", "machines"),
      page("Work on a machine", "current-machine"),
      page("Production and auto", "production"),
      page("Terminals", "terminals"),
    ],
  },
  {
    text: "configure",
    items: [
      page("Settings", "settings"),
      page("Colors and simple terminals", "display"),
      page("AGENTS.md", "agents-md"),
      page("Compaction", "compaction"),
      page("Web", "web"),
    ],
  },
  {
    text: "reference",
    items: [
      page("Command line", "command-line"),
      page("Words and keys", "words-and-keys"),
      page("What is asked, exactly", "asked-rules"),
      page("Tools of the agent", "tools"),
      page("Files", "files"),
    ],
  },
  {
    text: "help",
    items: [
      page("Troubleshooting", "troubleshooting"),
      page("Usage and costs", "costs"),
      page("Data and privacy", "privacy"),
      page("Develop", "develop"),
    ],
  },
];

export const VERSIONS = [{ name: "0.x", groups: PAGES_0X, moved: ["usage"] }];

export const CURRENT = VERSIONS.at(-1)!.name;

export const docsPath = (version: string, slug = "index") => `/${version}/docs/${slug === "index" ? "" : slug}`;
