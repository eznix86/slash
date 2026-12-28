import { join } from "node:path";
import type { Named, NpmInstall } from "~/inspect/install.ts";
import type { Locked } from "~/inspect/lock-files.ts";
import { bareName } from "~/inspect/npm-command.ts";
import { elsewhere, fromElsewhere, registriesOf } from "~/inspect/registries.ts";
import { isOwnTarball, isPublic, type Registry } from "~/inspect/registry.ts";
import { scanned } from "~/inspect/scan.ts";
import { registrySpec } from "~/inspect/specs.ts";
import { projectOf, treeOf } from "~/inspect/tree.ts";
import { type Candidate, type Finding, type Gathered, Refusal, type Services, type Subject } from "~/inspect/types.ts";

import { mapAtMost } from "~/support/map-at-most.ts";

const AT_ONCE = 8;
const YOUNG_MS = 90 * 86_400_000;
const NOT_PUBLIC = "it does not come from the public registry";
const NOT_ITS_OWN = "the lock file takes it from another address than its own";
const NOT_BUNDLED = "the lock file says it is bundled, and it is not";

const refusal = (name: string, finding: string): Finding => ({ name, finding, file: "" });

function previousOf(version: string, versions: Iterable<string>) {
  return [...versions]
    .filter((one) => !one.includes("-") && Bun.semver.order(one, version) < 0)
    .sort(Bun.semver.order)
    .at(-1);
}

type Entry = { locked: Locked; integrity: string; wasHere: boolean; registry: Registry; services: Services };

async function fetchPackage({ locked, integrity, wasHere, registry, services }: Entry, into: string): Promise<Subject> {
  const { name, version } = locked;
  const packument = await registry.packument(name);
  const listed = packument.versions.get(version);
  if (!listed) throw new Refusal("that version is not on the public registry");
  if (!isOwnTarball(listed.tarball, locked, services.registry)) throw new Refusal(NOT_ITS_OWN);
  const folder = join(into, "now");
  const limits = { signal: services.signal, withinMs: services.scanWithinMs };
  const unpacked = async (packed: Uint8Array, at: string) => scanned({ kind: "unpack", packed, into: at }, limits);
  await unpacked(await registry.tarball(listed, integrity), folder);
  const subject: Subject = {
    kind: "npm package",
    name,
    folder,
    published: listed.published,
    created: packument.created,
  };
  const isYoung = listed.published !== undefined && services.now - listed.published < YOUNG_MS;
  const earlier = wasHere || isYoung ? previousOf(version, packument.versions.keys()) : undefined;
  if (earlier === undefined) return subject;
  try {
    const old = packument.versions.get(earlier)!;
    await unpacked(await registry.tarball(old, old.integrity), join(into, "before"));
    return { ...subject, before: join(into, "before") };
  } catch {
    services.signal.throwIfAborted();
    return subject;
  }
}

async function publicVersion(registry: Registry, { name, version }: Locked) {
  const listed = (await registry.packument(name)).versions.get(version);
  if (!listed) throw new Refusal("that version is not on the public registry");
  return listed;
}

type Asking = { registry: Registry; services: Services; registries: Named[] };

async function publicSpecs(specs: string[], { registry, services, registries }: Asking) {
  const refused: Finding[] = [];
  const kept: string[] = [];
  for (const spec of specs) {
    const named = registrySpec(spec);
    const host = named && elsewhere(named.name, registries, services.registry);
    if (!named || host) {
      refused.push(refusal(spec, host ? fromElsewhere(host) : NOT_PUBLIC));
      continue;
    }
    try {
      await registry.packument(named.name);
      kept.push(spec);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      refused.push(refusal(bareName(spec), error.message));
    }
  }
  return { kept, refused };
}

async function isBundled({ bundled }: Locked, { registry, services, registries }: Asking) {
  const { owner, inside } = bundled!;
  if (doubt(owner, { registry, services, registries })) return false;
  const listed = await publicVersion(registry, owner);
  const packed = await registry.tarball(listed, owner.integrity ?? listed.integrity);
  const limits = { signal: services.signal, withinMs: services.scanWithinMs };
  return (await scanned({ kind: "paths", packed }, limits)).has(`${inside}/package.json`);
}

function doubt({ name, version, resolved }: Locked, { services, registries }: Asking) {
  const host = elsewhere(name, registries, services.registry);
  if (host) return fromElsewhere(host);
  if (!isPublic(resolved, services.registry) || !registrySpec(`${name}@${version}`)) return NOT_PUBLIC;
  return resolved && !isOwnTarball(resolved, { name, version }, services.registry) ? NOT_ITS_OWN : undefined;
}

type Gathering = {
  registry: Registry;
  services: Services;
  scratch: string;
  isKnown: (known: { key: string; print: string }) => boolean;
};

export async function npmSource(
  install: NpmInstall,
  { registry, services, scratch, isKnown }: Gathering,
): Promise<Gathered> {
  const registries = await registriesOf(install, projectOf(install.folder), scratch);
  const asking = { registry, services, registries };
  const { kept, refused } = await publicSpecs(install.specs, asking);
  if (install.specs.length > 0 && kept.length === 0) return { candidates: [], refused };
  const tree = await treeOf(install, kept, { scratch, services, registries });
  refused.push(...tree.refused);
  const candidates: Candidate[] = [];
  await mapAtMost(AT_ONCE, tree.brought, async (locked) => {
    const { name, version } = locked;
    const shown = version ? `${name}@${version}` : name;
    try {
      if (locked.bundled) {
        if (!(await isBundled(locked, asking))) refused.push(refusal(shown, NOT_BUNDLED));
        return;
      }
      const why = doubt(locked, asking);
      if (why) {
        refused.push(refusal(shown, why));
        return;
      }
      const key = `npm:${name}:${version}`;
      const isSeen = locked.integrity !== undefined && isKnown({ key, print: locked.integrity });
      const listed = isSeen ? undefined : await publicVersion(registry, locked);
      const integrity = locked.integrity ?? listed?.integrity;
      if (!integrity) throw new Refusal("it has no checksum");
      const wasHere = tree.had.has(name);
      candidates.push({
        name: shown,
        key,
        print: integrity,
        isAsked: tree.asked.has(name),
        wasHere,
        public: { name, version },
        fetch: (into) => fetchPackage({ locked, integrity, wasHere, registry, services }, into),
      });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      refused.push(refusal(shown, error.message));
    }
  });
  return { candidates, refused };
}
