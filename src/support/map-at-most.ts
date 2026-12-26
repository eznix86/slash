export async function mapAtMost<T, R>(most: number, items: readonly T[], run: (item: T) => Promise<R>) {
  const results: R[] = [];
  const waiting = items.entries();
  async function work() {
    for (const [index, item] of waiting) results[index] = await run(item);
  }
  await Promise.all(Array.from({ length: most }, work));
  return results;
}
