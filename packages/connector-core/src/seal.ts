// Tokens at rest (a subscription's connection to the service) are sealed with a key the host
// supplies: AES-256-GCM, the row they belong to bound in as additional data, so a value moved to
// another row does not open there. Records are kept in the clear (schema.ts, version 4); the key
// still opens records an earlier build sealed, when it migrates them.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export interface Sealer {
  seal(plaintext: string, context: string): string;
  open(sealed: string, context: string): string;
}

export function sealer(key: Uint8Array): Sealer {
  if (key.length !== 32) throw new Error("connector-core: the key must be 32 bytes");
  const k = Buffer.from(key);
  return {
    seal(plaintext, context) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", k, iv);
      cipher.setAAD(Buffer.from(context));
      const body = Buffer.concat([
        cipher.update(plaintext, "utf8"),
        cipher.final(),
        cipher.getAuthTag(),
      ]);
      return `v1.${iv.toString("base64url")}.${body.toString("base64url")}`;
    },
    open(sealed, context) {
      const [version, iv, body] = sealed.split(".");
      if (version !== "v1" || iv === undefined || body === undefined) {
        throw new Error("connector-core: a sealed value in an unknown format");
      }
      const data = Buffer.from(body, "base64url");
      const decipher = createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64url"));
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(data.subarray(data.length - 16));
      return Buffer.concat([
        decipher.update(data.subarray(0, data.length - 16)),
        decipher.final(),
      ]).toString("utf8");
    },
  };
}

/** SHA-256, base64url: the digest of a token or of a record. */
export function digest(text: string): string {
  return createHash("sha256").update(text).digest("base64url");
}

/** An opaque identifier, e.g. `sa_Q2x…`. */
export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(16).toString("base64url")}`;
}
