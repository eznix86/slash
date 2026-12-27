import { join } from "node:path";
import { isRecord } from "~/support/guards.ts";
import { messageOf } from "~/support/message-of.ts";
import { parsedJson } from "~/support/parsed-json.ts";
import { PUBLIC_KEY } from "~/updates/public-key.ts";
import { newKeys, publicKeyOf } from "~/updates/signature.ts";

const SERVICE = "slash-signing-key";
const NOT_FOUND = 44;
const SECRET = "SIGNING_KEY";
const RESTORE = `Restore the backup into the Keychain item ${SERVICE} and run again.`;
const repository = join(import.meta.dir, "..");

export type Run = (command: string[], input?: string) => Promise<{ code: number; output: string; error: string }>;

const run: Run = async (command, input) => {
  const child = Bun.spawn(command, {
    cwd: repository,
    stdin: input === undefined ? "ignore" : Buffer.from(input),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [output, error, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, output, error };
};

async function storedKey(running: Run) {
  const { code, output, error } = await running(["security", "find-generic-password", "-s", SERVICE, "-w"]);
  if (code === NOT_FOUND) return undefined;
  if (code !== 0) throw new Error(`The Keychain could not be read, so no key was made: ${error.trim()}`);
  const key = output.trim();
  if (!key) throw new Error(`The Keychain item ${SERVICE} is empty, so no key was made.`);
  return key;
}

async function requireNoSecret(running: Run) {
  const { code, output, error } = await running(["gh", "secret", "list", "--json", "name"]);
  if (code !== 0) throw new Error(`GitHub could not list the secrets, so no key was made: ${error.trim()}`);
  const secrets = parsedJson(output);
  if (!Array.isArray(secrets)) throw new Error("The list of GitHub secrets could not be read, so no key was made.");
  if (secrets.some((secret: unknown) => isRecord(secret) && secret.name === SECRET)) {
    throw new Error(`GitHub already has the secret ${SECRET}, so no key was made. ${RESTORE}`);
  }
}

async function keptKey(running: Run, publicKey: string) {
  const stored = await storedKey(running);
  if (stored) {
    if (publicKey && publicKeyOf(stored) !== publicKey) {
      throw new Error(`The Keychain holds another key than the one in use, so nothing was changed. ${RESTORE}`);
    }
    return stored;
  }
  if (publicKey) throw new Error(`The Keychain has no key and one is in use, so no key was made. ${RESTORE}`);
  await requireNoSecret(running);
  const { privateKey } = newKeys();
  await running(["security", "-i"], `add-generic-password -a slash -s ${SERVICE} -w ${privateKey}\n`);
  if ((await storedKey(running)) !== privateKey) throw new Error("The new key was not stored in the Keychain.");
  return privateKey;
}

type Current = { publicKey: string; publicKeyFile: string };

export async function setUp(running: Run, { publicKey: current, publicKeyFile }: Current) {
  const privateKey = await keptKey(running, current);
  const publicKey = publicKeyOf(privateKey);
  const { code, error } = await running(["gh", "secret", "set", SECRET], privateKey);
  if (code !== 0) throw new Error(`The secret ${SECRET} was not set: ${error.trim()}`);
  await Bun.write(publicKeyFile, `export const PUBLIC_KEY = "${publicKey}";\n`);
  return publicKey;
}

if (import.meta.main) {
  try {
    const publicKeyFile = join(repository, "src", "updates", "public-key.ts");
    const publicKey = await setUp(run, { publicKey: PUBLIC_KEY, publicKeyFile });
    console.log(`The private key is in the Keychain item ${SERVICE} and in the GitHub secret SIGNING_KEY.`);
    console.log(`Commit src/updates/public-key.ts, it now holds ${publicKey}`);
  } catch (error) {
    console.error(messageOf(error));
    process.exitCode = 1;
  }
}
