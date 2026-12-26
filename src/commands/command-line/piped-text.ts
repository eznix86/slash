export async function readPipedText(onSlow: () => void) {
  if (process.stdin.isTTY) return "";
  const slow = setTimeout(onSlow, 1000);
  try {
    return (await Bun.stdin.text()).trim();
  } finally {
    clearTimeout(slow);
  }
}
