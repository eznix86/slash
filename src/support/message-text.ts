export function textOf(message: { content?: unknown } | undefined) {
  const content = message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((block: { type?: string; text?: string }) => (block.type === "text" ? block.text : "")).join("");
}

export function isAnswered(stopReason: string | undefined) {
  return stopReason === "stop" || stopReason === "length";
}

export function endsExchange(message: { role?: string; stopReason?: string } | undefined) {
  return message?.role === "assistant" && message.stopReason !== "toolUse" && message.stopReason !== "error";
}
