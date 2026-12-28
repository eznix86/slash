const page = (text: string, slug: string) => ({ text, slug });

const PAGES_0X = [
  {
    text: "getting started",
    items: [
      page("Quick start", "index"),
      page("Give it a computer", "give-it-a-computer"),
      page("Requirements", "limits"),
      page("Installation", "installation"),
      page("Providers and login", "providers"),
      page("Models and thinking", "models"),
    ],
  },
  {
    text: "using slash",
    items: [
      page("Working with slash", "working"),
      page("Chat", "chat"),
      page("Sessions", "sessions"),
      page("slash asks first", "questions"),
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
      page("Parallel work in a chat", "background-work"),
      page("Subagents", "subagents"),
      page("Schedules", "schedules"),
    ],
  },
  {
    text: "machines",
    items: [
      page("Machines", "machines"),
      page("Current machine", "current-machine"),
      page("Production and auto", "production"),
      page("Terminals", "terminals"),
    ],
  },
  {
    text: "configure",
    items: [
      page("Settings", "settings"),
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
      page("Tools of the agent", "tools"),
      page("Files", "files"),
    ],
  },
  {
    text: "help",
    items: [
      page("Troubleshooting", "troubleshooting"),
      page("Usage and costs", "costs"),
      page("Usage report", "usage"),
      page("Data and privacy", "privacy"),
      page("Develop", "develop"),
    ],
  },
];

export const VERSIONS = [{ name: "0.x", groups: PAGES_0X }];

export const CURRENT = VERSIONS.at(-1)!.name;

export const docsPath = (version: string, slug = "index") => `/${version}/docs/${slug === "index" ? "" : slug}`;
