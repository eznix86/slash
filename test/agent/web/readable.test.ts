import { expect, test } from "bun:test";
import { readableText } from "~/agent/web/readable.ts";

const read = (page: string) => readableText(page, new URL("https://docs.example/guide/start"));

test("headings, paragraphs, links with addresses and lists", () => {
  const page = `<!doctype html><html><head><title>The guide</title></head><body>
    <h1>Start</h1><p>Read   the
    <a href="../api?a=1&amp;b=2">API <em>page</em></a> first.</p>
    <h2>Steps</h2><ul><li>one</li><li>two<ol><li>inner</li></ol></li></ul></body></html>`;

  expect(read(page)).toBe(
    "Title: The guide\n\n# Start\n\nRead the API page (https://docs.example/api?a=1&b=2) first.\n\n## Steps\n\n" +
      "- one\n- two\n  - inner",
  );
});

test("code keeps its lines and tables keep their cells", () => {
  const page = `<p>Run <code>bun test</code>:</p>
<pre><code>if (a &lt; b) {
    run();
}
</code></pre><table><thead><tr><th>Name</th><th>Size</th></tr></thead>
    <tr><td>a.ts</td> <td></td></tr></table>`;

  expect(read(page)).toBe("Run `bun test`:\n\n```\nif (a < b) {\n    run();\n}\n```\n\nName | Size\na.ts |");
});

test("scripts, styles, navigation and hidden parts go", () => {
  const page = `<style>p{}</style><script>steal()</script><nav><a href="/x">menu</a></nav>
    <div hidden>a</div><div aria-hidden="true">b</div><p style="display: none">c</p>
    <span style="VISIBILITY:hidden">d</span><div role="navigation">e</div><template>f</template>
    <noscript>g</noscript><svg><text>h</text></svg><iframe>i</iframe><!-- j -->
    <p>kept<br>too</p>`;

  expect(read(page)).toBe("kept\ntoo");
});

test("character references are read, the unknown ones stay", () => {
  expect(read("<p>&quot;caf&eacute;&quot; &amp;amp; &#233; &#x1F600; a&nbsp;b &mdash; &nothing; &#99999999;</p>")).toBe(
    '"café" &amp; é 😀 a b \u2014 &nothing; &#99999999;',
  );
});

test("a link without an address of the web is only its words", () => {
  expect(read('<a href="#top">up</a> <a href="javascript:x()">run</a> <a name="n">here</a>')).toBe("up run here");
});

test("a link without words is left out", () => {
  expect(read('<a href="/home"> <img src="logo.png"> </a> <a href="/next">next</a>')).toBe(
    "next (https://docs.example/next)",
  );
});

test("a large page is read in a moment", () => {
  const block = '<div><h2>Head</h2><p>Words <a href="/x">link</a> more.</p><table><tr><td>a</td></tr></table></div>\n';
  const started = performance.now();
  read(block.repeat(10_000));

  expect(performance.now() - started).toBeLessThan(3000);
});
