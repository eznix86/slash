import { fileURLToPath } from "node:url";
import { defineConfig } from "vitepress";

const BASE = "/slash/";
const REPOSITORY = "https://github.com/eznix86/slash";

const page = (text: string, link: string) => ({ text, link });

export default defineConfig({
  title: "slash",
  description: "A coding agent for the terminal",
  lang: "en-US",
  base: BASE,
  cleanUrls: true,
  vite: { resolve: { alias: { "~root": fileURLToPath(new URL("../..", import.meta.url)) } } },
  sitemap: { hostname: `https://eznix86.github.io${BASE}` },
  head: [["link", { rel: "icon", type: "image/svg+xml", href: `${BASE}logo.svg` }]],
  markdown: { theme: { light: "github-light-high-contrast", dark: "github-dark" } },
  themeConfig: {
    logo: { src: "/logo.svg", alt: "" },
    nav: [{ text: "docs", link: "/", activeMatch: "^/" }],
    socialLinks: [{ icon: "github", link: REPOSITORY }],
    search: { provider: "local" },
    outline: { level: [2, 3], label: "on this page" },
    editLink: { pattern: `${REPOSITORY}/edit/main/docs/:path`, text: "edit on GitHub" },
    docFooter: { prev: "previous", next: "next" },
    sidebar: [
      {
        text: "getting started",
        items: [
          page("Quick start", "/"),
          page("Installation", "/installation"),
          page("Providers and login", "/providers"),
        ],
      },
      {
        text: "using slash",
        items: [
          page("Working with slash", "/working"),
          page("Chat", "/chat"),
          page("Sessions", "/sessions"),
          page("Background runs", "/background-runs"),
          page("Your own commands (!)", "/your-commands"),
          page("Undo", "/undo"),
          page("Todos", "/todos"),
          page("Memory", "/memory"),
        ],
      },
      {
        text: "machines",
        items: [
          page("Machines", "/machines"),
          page("Current machine", "/current-machine"),
          page("Production and auto", "/production"),
        ],
      },
      {
        text: "more",
        items: [
          page("Background work", "/background-work"),
          page("Terminals", "/terminals"),
          page("Schedules", "/schedules"),
          page("Subagents", "/subagents"),
          page("Web", "/web"),
          page("Compaction", "/compaction"),
        ],
      },
      {
        text: "configure",
        items: [page("Settings", "/settings"), page("Models and thinking", "/models"), page("AGENTS.md", "/agents-md")],
      },
      {
        text: "reference",
        items: [
          page("Command line", "/command-line"),
          page("Words and keys", "/words-and-keys"),
          page("Tools of the agent", "/tools"),
          page("Files", "/files"),
          page("Questions and risky actions", "/questions"),
        ],
      },
      {
        text: "help",
        items: [
          page("Troubleshooting", "/troubleshooting"),
          page("Usage and costs", "/costs"),
          page("Data and privacy", "/privacy"),
          page("Known limits", "/limits"),
          page("Develop", "/develop"),
        ],
      },
    ],
  },
});
