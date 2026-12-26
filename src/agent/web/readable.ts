import { withCharacters } from "~/agent/web/entities.ts";
import { pageText } from "~/agent/web/page-text.ts";

const REMOVED = new Set(["script", "style", "noscript", "template", "nav", "svg", "iframe", "button", "select"]);
const PARAGRAPHS = new Set(["p", "div", "section", "article", "main", "header", "footer", "aside", "blockquote"]);
const BLOCKS = "address,dl,dt,dd,figure,figcaption,form,fieldset,details,summary,hr,table,caption";

const DEEPEST_INDENT = 8;

type Element = HTMLRewriterTypes.Element;

export function readableText(html: string, address: URL) {
  return written(withoutHidden(html), address);
}

function isHidden(element: Element) {
  return (
    REMOVED.has(element.tagName) ||
    element.hasAttribute("hidden") ||
    element.getAttribute("aria-hidden") === "true" ||
    element.getAttribute("role") === "navigation" ||
    /display\s*:\s*none|visibility\s*:\s*hidden/i.test(element.getAttribute("style") ?? "")
  );
}

function withoutHidden(html: string) {
  return new HTMLRewriter()
    .on("*", {
      element(element) {
        if (isHidden(element)) element.remove();
      },
    })
    .transform(html);
}

function written(html: string, address: URL) {
  const page = pageText();
  let title = "";
  let raw = "";
  let inTitle = false;
  let preformatted = 0;
  let depth = 0;
  let cells = 0;

  const paragraph = (element: Element) => {
    page.breakLines(2);
    closing(element, () => page.breakLines(2));
  };

  function take() {
    const text = withCharacters(raw);
    raw = "";
    if (inTitle) title += text;
    else if (preformatted > 0) page.verbatim(text);
    else page.words(text);
  }

  new HTMLRewriter()
    .on([...PARAGRAPHS].join(), { element: paragraph })
    .on(BLOCKS, { element: () => page.breakLines(1) })
    .on("title", {
      element(element) {
        inTitle = true;
        closing(element, () => (inTitle = false));
      },
    })
    .on("h1,h2,h3,h4,h5,h6", {
      element(element) {
        page.breakLines(2);
        page.verbatim(`${"#".repeat(Number(element.tagName[1]))} `);
        closing(element, () => page.breakLines(2));
      },
    })
    .on("ul,ol", {
      element(element) {
        page.breakLines(depth === 0 ? 2 : 1);
        depth++;
        closing(element, () => {
          depth--;
          page.breakLines(depth === 0 ? 2 : 1);
        });
      },
    })
    .on("li", {
      element() {
        page.breakLines(1);
        page.verbatim(`${"  ".repeat(Math.min(Math.max(depth - 1, 0), DEEPEST_INDENT))}- `);
      },
    })
    .on("br", { element: () => page.verbatim("\n") })
    .on("tr", {
      element() {
        cells = 0;
        page.breakLines(1);
      },
    })
    .on("th,td", {
      element() {
        if (cells++ > 0) page.between(" | ");
      },
    })
    .on("pre", {
      element(element) {
        page.breakLines(2);
        page.verbatim("```\n");
        preformatted++;
        closing(element, () => {
          preformatted--;
          page.breakLines(1);
          page.verbatim("```");
          page.breakLines(2);
        });
      },
    })
    .on("code", {
      element(element) {
        if (preformatted > 0) return;
        page.verbatim("`");
        closing(element, () => page.verbatim("`"));
      },
    })
    .on("a[href]", {
      element(element) {
        const target = page.isFull() ? undefined : linkOf(element.getAttribute("href")!, address);
        if (!target) return;
        const before = page.wordsSoFar();
        closing(element, () => {
          if (page.wordsSoFar() > before) page.verbatim(` (${target})`);
        });
      },
    })
    .onDocument({
      text(chunk) {
        raw += chunk.text;
        if (chunk.lastInTextNode) take();
      },
    })
    .transform(html);

  const named = title.replace(/\s+/g, " ").trim();
  return [named && `Title: ${named}`, page.text()].filter(Boolean).join("\n\n");
}

function closing(element: Element, ended: () => void) {
  if (element.canHaveContent && !element.selfClosing) element.onEndTag(ended);
}

function linkOf(href: string, address: URL) {
  const written = withCharacters(href).trim();
  if (written.startsWith("#")) return undefined;
  const target = URL.parse(written, address.href);
  return target?.protocol === "http:" || target?.protocol === "https:" ? target.href : undefined;
}
