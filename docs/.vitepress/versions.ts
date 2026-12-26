const page = (text: string, slug: string) => ({ text, slug });

const PAGES_0X = [
  {
    text: "getting started",
    items: [
      page("Quick start", "index"),
      page("Installation", "installation"),
      page("Providers and login", "providers"),
    ],
  },
  {
    text: "using slash",
    items: [
      page("Working with slash", "working"),
      page("Chat", "chat"),
      page("Sessions", "sessions"),
      page("Background runs", "background-runs"),
      page("Your own commands (!)", "your-commands"),
      page("Undo", "undo"),
      page("Todos", "todos"),
      page("Memory", "memory"),
    ],
  },
  {
    text: "machines",
    items: [
      page("Machines", "machines"),
      page("Current machine", "current-machine"),
      page("Production and auto", "production"),
    ],
  },
  {
    text: "more",
    items: [
      page("Background work", "background-work"),
      page("Terminals", "terminals"),
      page("Schedules", "schedules"),
      page("Subagents", "subagents"),
      page("Web", "web"),
      page("Compaction", "compaction"),
    ],
  },
  {
    text: "configure",
    items: [page("Settings", "settings"), page("Models and thinking", "models"), page("AGENTS.md", "agents-md")],
  },
  {
    text: "reference",
    items: [
      page("Command line", "command-line"),
      page("Words and keys", "words-and-keys"),
      page("Tools of the agent", "tools"),
      page("Files", "files"),
      page("Questions and risky actions", "questions"),
    ],
  },
  {
    text: "help",
    items: [
      page("Troubleshooting", "troubleshooting"),
      page("Usage and costs", "costs"),
      page("Data and privacy", "privacy"),
      page("Known limits", "limits"),
      page("Develop", "develop"),
    ],
  },
];

export const VERSIONS = [{ name: "0.x", groups: PAGES_0X }];

export const CURRENT = VERSIONS.at(-1)!.name;

export const docsPath = (version: string, slug = "index") => `/${version}/docs/${slug === "index" ? "" : slug}`;
