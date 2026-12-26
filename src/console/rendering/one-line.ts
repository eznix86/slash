export function flatten(message: string) {
  return message.replace(/\s+/g, " ").trim();
}

export function oneLine(message: string) {
  const flat = flatten(message);
  return flat.length > 200 ? `${flat.slice(0, 197)}...` : flat;
}
