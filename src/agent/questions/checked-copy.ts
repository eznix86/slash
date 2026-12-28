const DOWNLOAD = /(?<![\w./-])(?:curl|wget)\s[^|;&<>()$`\n]*(?=[|)]|$)/g;

const quoted = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;

export function withCopy(command: string, url: string, path: string) {
  const [download, ...others] = [...command.matchAll(DOWNLOAD)];
  if (!download || others.length > 0 || !download[0].includes(url)) return undefined;
  if (command.split(/(?<![\w./-])(?:curl|wget)\s/).length !== 2) return undefined;
  const rest = command.slice(download.index + download[0].length);
  const gap = rest.startsWith("|") ? " " : "";
  return `${command.slice(0, download.index)}cat ${quoted(path)}${gap}${rest}`;
}
