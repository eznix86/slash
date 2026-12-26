import { expect, test } from "bun:test";
import { readPage } from "~/agent/web/read.ts";
import { readableText } from "~/agent/web/readable.ts";
import { systemClock } from "~/support/clock.ts";
import { fakeNetwork, html } from "~test/support/web.ts";

const read = (page: string, path = "/a") => readableText(page, new URL(`https://a.example${path}`));
const fiveMegabytes = (unit: string) => unit.repeat(Math.floor((5 * 1024 * 1024) / unit.length));

const SLOW_PAGE = `${"<div>".repeat(500_000)}${"</x>".repeat(500_000)}`;

function fetched(page: string, stop?: AbortSignal) {
  const { network } = fakeNetwork(() => html(page));
  return readPage({ url: "https://a.example/" }, { network, clock: systemClock }, stop);
}

test("many line breaks before many rules are converted in a moment", () => {
  const started = performance.now();
  const text = read(`a${"<br>".repeat(30_000)}${"<hr>".repeat(30_000)}b`);

  expect(performance.now() - started).toBeLessThan(1000);
  expect(text).toBe("a\n\n\nb");
});

test("lists inside lists stop indenting", () => {
  const text = read(`${"<ul>".repeat(500)}${"<li>x".repeat(2000)}`);

  expect(Math.max(...text.split("\n").map((line) => line.indexOf("-")))).toBe(16);
  expect(text.length).toBeLessThan(100_000);
});

test("the text of a page stops at a limit and says so", () => {
  const text = read('<a href="x">y</a> '.repeat(1000), `/${"long/".repeat(800)}`);

  expect(text.length).toBeLessThan(2_100_000);
  expect(text).toEndWith("[The page is cut here: its text is over 2,000,000 characters]");
});

test.each([
  ["breaks and rules", `a${fiveMegabytes("<br>").slice(0, 2_600_000)}${fiveMegabytes("<hr>").slice(0, 2_600_000)}`],
  ["unclosed lists", `${"<ul>".repeat(10_000)}${"<li>x".repeat(100_000)}`],
  ["end tags that open nothing", SLOW_PAGE],
])("a hostile page of %s is converted or refused within a second", async (_, page) => {
  const started = performance.now();
  await fetched(page).then(
    () => {},
    (error: Error) => expect(error.message).toContain("too complex"),
  );

  expect(performance.now() - started).toBeLessThan(1000);
});

test("Ctrl+C stops a page that is being converted", async () => {
  const stop = new AbortController();
  const text = fetched(SLOW_PAGE, stop.signal);
  const started = performance.now();
  setTimeout(() => stop.abort(new Error("stopped by the user")), 100);

  await expect(text).rejects.toThrow("stopped by the user");
  expect(performance.now() - started).toBeLessThan(500);
});
