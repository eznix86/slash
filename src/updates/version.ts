const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z]+([.-][0-9A-Za-z]+)*)?$/;

export const isVersion = (value: unknown): value is string => typeof value === "string" && VERSION.test(value);

const isCandidate = (version: string) => version.includes("-");

export const isNewer = (version: string, than: string) => Bun.semver.order(version, than) > 0;

export const newestFirst = (versions: readonly string[]) => versions.toSorted(Bun.semver.order).reverse();

export function newestFor(current: string, released: readonly string[]) {
  const offered = isCandidate(current) ? released : released.filter((version) => !isCandidate(version));
  return newestFirst(offered)[0];
}
