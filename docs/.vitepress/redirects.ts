import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { docsPath, VERSIONS } from "~root/docs/.vitepress/versions.ts";

function destinations() {
  const newest = new Map<string, string>();
  for (const { name, groups, moved } of VERSIONS) {
    const slugs = [...groups.flatMap((group) => group.items.map((item) => item.slug)), ...moved];
    for (const slug of slugs) newest.set(slug, docsPath(name, slug));
  }
  return newest;
}

function redirectPage({ canonical, path }: { canonical: string; path: string }) {
  return `<!doctype html>
<html lang="en-US">
<meta charset="utf-8">
<title>Moved</title>
<link rel="canonical" href="${canonical}">
<script>location.replace(${JSON.stringify(path)} + location.search + location.hash)</script>
<meta http-equiv="refresh" content="0; url=${path}">
<p><a href="${path}">This page moved.</a></p>
</html>
`;
}

type Target = { outDir: string; base: string; site: string };

export async function writeRedirects({ outDir, base, site }: Target) {
  for (const [slug, path] of destinations()) {
    const old = slug === "index" ? ["docs/index.html"] : [`${slug}.html`, `docs/${slug}.html`];
    for (const file of old) {
      const target = join(outDir, file);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, redirectPage({ canonical: `${site}${path}`, path: `${base}${path.slice(1)}` }), {
        flag: "wx",
      });
    }
  }
}
