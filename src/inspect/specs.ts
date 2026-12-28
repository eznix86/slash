import { bareName } from "~/inspect/npm-command.ts";

const NAME = /^(@[\w.-]+\/)?\w[\w.-]*$/;

export function isRegistryRange(range: string): boolean {
  if (range.startsWith("npm:")) return registrySpec(range.slice(4)) !== undefined;
  if (/^(workspace|catalog):/.test(range)) return true;
  return !/[/:\\]/.test(range) && !range.startsWith(".") && !range.endsWith(".tgz");
}

export function registrySpec(spec: string): { name: string } | undefined {
  const target = /^@?[^@]+@npm:(.+)$/.exec(spec)?.[1] ?? spec;
  const name = bareName(target);
  if (!NAME.test(name) || name.endsWith(".tgz") || spec.startsWith("-")) return undefined;
  return isRegistryRange(target.slice(name.length + 1)) ? { name } : undefined;
}
