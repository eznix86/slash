import { chmod, rename, writeFile } from "node:fs/promises";
import type { Credential, CredentialStore } from "@earendil-works/pi-ai";
import { spelled } from "~/config/name.ts";
import { readStoredJson } from "~/config/stored-json.ts";
import { isRecord } from "~/support/guards.ts";
import { waitForLock } from "~/support/lock.ts";

type Credentials = Record<string, Credential>;

export class FileCredentialStore implements CredentialStore {
  constructor(
    private readonly path: string,
    private readonly lockPath: string,
    private readonly remedy = `Fix it, or delete it and connect again with ${spelled("providers")}.`,
  ) {}

  async read(providerId: string) {
    return (await this.#load())[providerId];
  }

  async list() {
    return Object.entries(await this.#load()).map(([providerId, { type }]) => ({ providerId, type }));
  }

  async modify(providerId: string, change: (current: Credential | undefined) => Promise<Credential | undefined>) {
    using _lock = await waitForLock(this.lockPath);
    const current = (await this.#load())[providerId];
    const next = await change(current);
    if (!next) return current;
    await this.#save({ ...(await this.#load()), [providerId]: next });
    return next;
  }

  async delete(providerId: string) {
    using _lock = await waitForLock(this.lockPath);
    const { [providerId]: _, ...rest } = await this.#load();
    await this.#save(rest);
  }

  async #load(): Promise<Credentials> {
    return (await readStoredJson(this.path, { isValid: isCredentials, remedy: this.remedy })) ?? {};
  }

  async #save(credentials: Credentials) {
    const temporary = `${this.path}.tmp`;
    await writeFile(temporary, JSON.stringify(credentials, null, 2), { mode: 0o600 });
    await chmod(temporary, 0o600);
    await rename(temporary, this.path);
  }
}

function isCredentials(value: unknown): value is Credentials {
  return isRecord(value) && Object.values(value).every(isCredential);
}

function isCredential(value: unknown) {
  return isRecord(value) && (value.type === "api_key" || value.type === "oauth");
}
