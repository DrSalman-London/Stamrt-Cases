import { createHash } from "node:crypto";
import { compactVerify, decodeProtectedHeader, importJWK, SignJWT, type JWTPayload } from "jose";
import type { ToolKeys } from "./keys.js";

/**
 * A receipt is a compact JWS issued by the server after it has validated and
 * scored an attempt. It covers the case and scoring versions, the reference,
 * a SHA 256 digest of the accepted choices, the official objective score and
 * the server timestamp. It proves that SmartCase issued the record; it does
 * not prove who made the decisions or that no assistance was used.
 */
export interface ReceiptInput {
  reference: string;
  case_id: string;
  case_version: number;
  scoring_version: string;
  submission: unknown;
  auto_score: number;
  auto_max: number;
  submitted_at: Date | string;
  tenant_id: string;
}

export const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("base64url");

export async function signReceipt(keys: ToolKeys, r: ReceiptInput): Promise<string> {
  return new SignJWT({
    reference: r.reference,
    case_id: r.case_id,
    case_version: r.case_version,
    scoring_version: r.scoring_version,
    choices_sha256: digest(r.submission),
    auto_score: r.auto_score,
    auto_max: r.auto_max,
    submitted_at: new Date(r.submitted_at).toISOString(),
    tenant: digest(r.tenant_id).slice(0, 16), // pseudonymous tenant tag
  })
    .setProtectedHeader({ alg: "RS256", kid: keys.kid, typ: "smartcase-receipt+jwt" })
    .setIssuer("smartcase")
    .setIssuedAt()
    .sign(keys.privateKey);
}

export async function verifyReceipt(
  keys: ToolKeys,
  receipt: string,
): Promise<{ valid: true; claims: JWTPayload & Record<string, unknown> } | { valid: false; reason: string }> {
  try {
    const header = decodeProtectedHeader(receipt);
    if (header.kid !== keys.kid) return { valid: false, reason: "This receipt was not signed by a current SmartCase key." };
    const key = await importJWK(keys.publicJwk, "RS256");
    const { payload } = await compactVerify(receipt, key, { algorithms: ["RS256"] });
    const claims = JSON.parse(new TextDecoder().decode(payload));
    if (claims.iss !== "smartcase") return { valid: false, reason: "Unknown issuer." };
    return { valid: true, claims };
  } catch {
    return { valid: false, reason: "The signature does not verify. The receipt may have been altered." };
  }
}
