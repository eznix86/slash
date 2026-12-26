export type Content = { kind: "html" } | { kind: "text" } | { kind: "unreadable"; what: string };

const MEDIA_TYPE = /^[\w.+-]{1,40}\/[\w.+-]{1,80}$/;
const TEXT_TYPES = /^text\/|^application\/(([\w.-]+\+)?(json|xml)|javascript|x-ndjson|x-yaml|yaml|toml)$/;

export function contentOf(type: string, bytes: Buffer): Content {
  const [essence = ""] = type.toLowerCase().split(";");
  const media = essence.trim();
  if (media === "") return sniffed(bytes);
  if (media === "text/html" || media === "application/xhtml+xml") return { kind: "html" };
  if (media === "application/pdf") return { kind: "unreadable", what: "a PDF" };
  if (media.startsWith("image/")) return { kind: "unreadable", what: "an image" };
  if (TEXT_TYPES.test(media)) return { kind: "text" };
  return { kind: "unreadable", what: MEDIA_TYPE.test(media) ? media : "an unknown type" };
}

function sniffed(bytes: Buffer): Content {
  const start = bytes.subarray(0, 8000).toString();
  if (start.includes("\0")) return { kind: "unreadable", what: "binary data" };
  return /^\s*<(!doctype html|html)/i.test(start) ? { kind: "html" } : { kind: "text" };
}

export function decoded(type: string, bytes: Buffer, kind: "html" | "text") {
  const declared = /charset=["']?([\w-]+)/i;
  const inPage = () => bytes.subarray(0, 2000).toString("latin1").match(declared)?.[1];
  const charset = type.match(declared)?.[1] ?? (kind === "html" ? inPage() : undefined);
  try {
    return new TextDecoder((charset ?? "utf-8") as Bun.Encoding).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}
