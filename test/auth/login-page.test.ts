import { expect, test } from "bun:test";
import { join } from "node:path";
import { oauthErrorHtml, oauthSuccessHtml } from "@earendil-works/pi-ai/utils/oauth-page";

const colors = (svg: string) => [...new Set(svg.match(/#[0-9A-F]{6}/g))].sort();

test("the page after a sign-in in the browser shows the logo of slash", async () => {
  const logo = await Bun.file(join(import.meta.dir, "../../docs/public/logo.svg")).text();
  for (const page of [oauthSuccessHtml("Signed in"), oauthErrorHtml("Failed")]) {
    const [shown = ""] = /<svg[\s\S]*<\/svg>/.exec(page) ?? [];
    expect(colors(shown)).toEqual(colors(logo));
  }
});
