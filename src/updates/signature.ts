import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject, sign, verify } from "node:crypto";

export type Released = { version: string; archive: string; sum: string };

const signedText = ({ version, archive, sum }: Released) => Buffer.from(`slash ${version} ${archive} ${sum}\n`);

const derOf = (key: string) => ({ key: Buffer.from(key, "base64"), format: "der" }) as const;

const publicLine = (key: KeyObject) => key.export({ format: "der", type: "spki" }).toString("base64");

export function newKeys() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    publicKey: publicLine(publicKey),
  };
}

export function publicKeyOf(privateKey: string) {
  return publicLine(createPublicKey(createPrivateKey({ ...derOf(privateKey), type: "pkcs8" })));
}

export function signatureOf(released: Released, privateKey: string) {
  const key = createPrivateKey({ ...derOf(privateKey), type: "pkcs8" });
  return sign(null, signedText(released), key).toString("base64");
}

export function isSigned(released: Released, signature: string, publicKey: string) {
  try {
    const key = createPublicKey({ ...derOf(publicKey), type: "spki" });
    return verify(null, signedText(released), key, Buffer.from(signature.trim(), "base64"));
  } catch {
    return false;
  }
}
