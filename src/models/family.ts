const DATE = /^\d{8}$/;

export const partsOf = (id: string) => id.toLowerCase().split(/[-/:_]/);

const versionOf = (id: string) =>
  partsOf(id)
    .filter((part) => /^\d+(\.\d+)*$/.test(part) && !DATE.test(part))
    .flatMap((part) => part.split(".").map(Number));

function compareVersions(left: number[], right: number[]) {
  for (let at = 0; at < Math.max(left.length, right.length); at++) {
    const difference = (left[at] ?? 0) - (right[at] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export const newestFirst = (left: string, right: string) => compareVersions(versionOf(right), versionOf(left));

export function newestOfFamily<Model extends { id: string; provider: string }>(
  models: readonly Model[],
  family: string,
  usualProvider?: string,
) {
  const members = models.filter(({ id }) => partsOf(id).includes(family.toLowerCase()));
  const usual = members.filter(({ provider }) => provider === usualProvider);
  const [newest, ...older] = (usual.length > 0 ? usual : members).toSorted(
    (left, right) => newestFirst(left.id, right.id) || left.id.length - right.id.length,
  );
  if (!newest) return [];
  const rivals = older.filter(
    ({ id, provider }) => provider !== newest.provider && compareVersions(versionOf(id), versionOf(newest.id)) === 0,
  );
  return [newest, ...rivals];
}
