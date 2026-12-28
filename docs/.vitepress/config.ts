import { fileURLToPath } from "node:url";
import { defineConfig } from "vitepress";
import { writeRedirects } from "~root/docs/.vitepress/redirects.ts";
import { CURRENT, docsPath, VERSIONS } from "~root/docs/.vitepress/versions.ts";

const BASE = "/slash/";
const SITE = "https://eznix86.github.io/slash";
const REPOSITORY = "https://github.com/eznix86/slash";

export default defineConfig({
  title: "slash",
  description: "An open source agent for your shell and your servers",
  lang: "en-US",
  base: BASE,
  cleanUrls: true,
  vite: { resolve: { alias: { "~root": fileURLToPath(new URL("../..", import.meta.url)) } } },
  sitemap: { hostname: `${SITE}/` },
  rewrites: Object.fromEntries(VERSIONS.map(({ name }) => [`${name}/:page`, `${name}/docs/:page`])),
  buildEnd: ({ outDir }) => writeRedirects({ outDir, base: BASE, site: SITE }),
  transformHead({ pageData, title, description }) {
    const address = `${SITE}/${pageData.relativePath.replace(/(^|\/)index\.md$/, "$1").replace(/\.md$/, "")}`;
    const card = {
      "og:type": "website",
      "og:site_name": "slash",
      "og:title": title,
      "og:description": description,
      "og:url": address,
      "og:image": `${SITE}/card.png`,
      "og:image:width": "1200",
      "og:image:height": "630",
      "og:image:alt":
        "The slash logo and the words: type / and get it done. Below, slash asks before it deletes old logs on a production server",
      "twitter:card": "summary_large_image",
    };
    return Object.entries(card).map(([property, content]) => ["meta", { property, content }]);
  },
  head: [["link", { rel: "icon", type: "image/svg+xml", href: `${BASE}logo.svg` }]],
  markdown: { theme: { light: "github-light-high-contrast", dark: "github-dark" } },
  themeConfig: {
    logo: { src: "/logo.svg", alt: "" },
    nav: [
      { text: "docs", link: docsPath(CURRENT), activeMatch: "/docs/" },
      { component: "VersionLabel", props: { versions: VERSIONS.map(({ name }) => name) } },
    ],
    socialLinks: [{ icon: "github", link: REPOSITORY }],
    search: { provider: "local" },
    outline: { level: [2, 3], label: "on this page" },
    editLink: { pattern: `${REPOSITORY}/edit/main/docs/:path`, text: "edit on GitHub" },
    docFooter: { prev: "previous", next: "next" },
    sidebar: Object.fromEntries(
      VERSIONS.map(({ name, groups }) => [
        docsPath(name),
        groups.map(({ text, items }) => ({
          text,
          items: items.map((page) => ({ text: page.text, link: docsPath(name, page.slug) })),
        })),
      ]),
    ),
  },
});
