import { CURRENT, docsPath } from "~root/docs/.vitepress/versions.ts";

export function docsLink(page = "index") {
  const [slug, anchor] = page.split("#");
  return docsPath(CURRENT, slug) + (anchor ? `#${anchor}` : "");
}
