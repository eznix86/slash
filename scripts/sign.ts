import { basename } from "node:path";
import { messageOf } from "~/support/message-of.ts";
import { PUBLIC_KEY } from "~/updates/public-key.ts";
import { isSigned, signatureOf } from "~/updates/signature.ts";

type Signing = { version: string; archives: string[]; signingKey: string | undefined; publicKey: string };

export async function signArchives({ version, archives, signingKey, publicKey }: Signing) {
  if (!version || archives.length === 0) throw new Error("Usage: bun scripts/sign.ts <version> <archive>...");
  if (!signingKey) throw new Error("SIGNING_KEY is not set.");
  for (const path of archives) {
    const sum = new Bun.CryptoHasher("sha256").update(await Bun.file(path).bytes()).digest("hex");
    const released = { version, archive: basename(path), sum };
    const signature = signatureOf(released, signingKey);
    await Bun.write(`${path}.sig`, `${signature}\n`);
    if (!isSigned(released, signature, publicKey)) {
      throw new Error("SIGNING_KEY does not match the key in src/updates/public-key.ts.");
    }
  }
}

if (import.meta.main) {
  const [version = "", ...archives] = process.argv.slice(2);
  try {
    await signArchives({ version, archives, signingKey: process.env.SIGNING_KEY, publicKey: PUBLIC_KEY });
  } catch (error) {
    console.error(messageOf(error));
    process.exitCode = 1;
  }
}
