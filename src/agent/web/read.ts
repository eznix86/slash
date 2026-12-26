import { contentOf, decoded } from "~/agent/web/content.ts";
import { bareHost } from "~/agent/web/destination.ts";
import { partOf } from "~/agent/web/parts.ts";
import { convertedText } from "~/agent/web/convert.ts";
import { bodyOf, timeLimit, type Web } from "~/agent/web/request.ts";
import { asWebData } from "~/agent/web/untrusted.ts";
import { visit } from "~/agent/web/visit.ts";

export type PageRequest = { url: string; start?: number };

export async function readPage({ url: asked, start = 0 }: PageRequest, { network, clock }: Web, stop?: AbortSignal) {
  using limit = timeLimit(clock, stop);
  const { url, response } = await visit(asked, network, limit.signal);
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`The server answered ${response.status}`);
  }
  const bytes = await bodyOf(response, bareHost(url), limit.signal);
  const type = response.headers.get("content-type") ?? "";
  const part = partOf(await textOf(type, bytes, url, limit.signal), Math.max(Math.trunc(start), 0));
  const from = start > 0 ? `, from character ${start}` : "";
  const framed = asWebData("web-page", `Web page ${url.href}${from}`, part.text);
  if (part.next === undefined) return framed;
  return `${framed}\n[More follows. Call web_read with the same url and start=${part.next} for the next part.]`;
}

async function textOf(type: string, bytes: Buffer, url: URL, signal: AbortSignal) {
  const content = contentOf(type, bytes);
  switch (content.kind) {
    case "html":
      return convertedText(decoded(type, bytes, content.kind), url, signal);
    case "text":
      return decoded(type, bytes, content.kind);
    case "unreadable":
      throw new Error(`Cannot read ${content.what}: only web pages and text can be read`);
  }
}
