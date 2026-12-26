import { clean } from "~/console/rendering/clean.ts";

export function renderMarkdown(markdown: string, { columns, colors }: { columns: number; colors: boolean }) {
  return Bun.markdown.ansi(clean(markdown), { columns, colors });
}
