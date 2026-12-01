import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exportJWK, generateKeyPair, importJWK, type JWK, type KeyLike } from "jose";

/**
 * The tool's RS256 key pair, used to sign Deep Linking responses (and, later,
 * attempt receipts). Development keeps it in .keys/; production loads it from
 * AWS KMS or Secrets Manager and never writes it to disk.
 */
export interface ToolKeys {
  kid: string;
  privateKey: KeyLike;
  publicJwk: JWK;
}

export async function loadToolKeys(dir: string, name = "tool"): Promise<ToolKeys> {
  const file = join(dir, `${name}.private.jwk.json`);
  const fromEnv = process.env[`${name.toUpperCase().replace(/-/g, "_")}_PRIVATE_JWK`];
  let privateJwk: JWK;
  if (fromEnv) {
    // Serverless and production: key supplied as a secret, as JSON or base64 JSON.
    const raw = fromEnv.trim();
    privateJwk = JSON.parse(raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8"));
  } else if (existsSync(file)) {
    privateJwk = JSON.parse(readFileSync(file, "utf8"));
  } else {
    const { privateKey } = await generateKeyPair("RS256", { extractable: true });
    privateJwk = await exportJWK(privateKey);
    privateJwk.kid = `${name}-${Date.now().toString(36)}`;
    privateJwk.alg = "RS256";
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, JSON.stringify(privateJwk), { mode: 0o600 });
  }
  const { d, p, q, dp, dq, qi, ...pub } = privateJwk;
  return {
    kid: privateJwk.kid!,
    privateKey: (await importJWK(privateJwk, "RS256")) as KeyLike,
    publicJwk: { ...pub, use: "sig", alg: "RS256" },
  };
}
