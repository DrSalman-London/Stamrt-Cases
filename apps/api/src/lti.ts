import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { createRemoteJWKSet, decodeJwt, jwtVerify, SignJWT, type JWTPayload } from "jose";
import type { CaseEnvelope } from "@smartcase/core";
import { config } from "./config.js";
import { tx, type Db } from "./db.js";
import type { ToolKeys } from "./keys.js";

const LTI = "https://purl.imsglobal.org/spec/lti/claim/";
const DL = "https://purl.imsglobal.org/spec/lti-dl/claim/";

export class LaunchError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
function jwksFor(url: string) {
  let set = jwksCache.get(url);
  if (!set) {
    set = createRemoteJWKSet(new URL(url));
    jwksCache.set(url, set);
  }
  return set;
}

export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
const random = (n = 32) => randomBytes(n).toString("base64url");

const INSTRUCTOR_ROLES = [
  "http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor",
  "http://purl.imsglobal.org/vocab/lis/v2/membership#Administrator",
  "http://purl.imsglobal.org/vocab/lis/v2/membership#ContentDeveloper",
  "http://purl.imsglobal.org/vocab/lis/v2/institution/person#Administrator",
];

export function mapRole(roles: unknown): "instructor" | "learner" {
  const list = Array.isArray(roles) ? (roles as string[]) : [];
  return list.some((r) => INSTRUCTOR_ROLES.includes(r)) ? "instructor" : "learner";
}

/** Escape for HTML attribute values. */
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function autoPostForm(action: string, fields: Record<string, string>, note = "Continuing") {
  const inputs = Object.entries(fields)
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(note)}</title></head>
<body><form method="post" action="${esc(action)}">${inputs}<noscript><button type="submit">${esc(note)}</button></noscript></form>
<script>document.forms[0].submit()</script></body></html>`;
}

export function registerLti(app: FastifyInstance, db: Db, keys: ToolKeys, cases: Map<string, CaseEnvelope>) {
  app.get("/.well-known/jwks.json", async () => ({ keys: [keys.publicJwk] }));

  // Step 1: third party initiated login (LTI 1.3 core, 5.1.1).
  const login = async (params: Record<string, string | undefined>, reply: FastifyReply) => {
    const { iss, login_hint, target_link_uri, lti_message_hint, client_id } = params;
    if (!iss || !login_hint) throw new LaunchError("Missing iss or login_hint.");
    const q = client_id
      ? await db.query("SELECT * FROM lti_platforms WHERE issuer=$1 AND client_id=$2", [iss, client_id])
      : await db.query("SELECT * FROM lti_platforms WHERE issuer=$1", [iss]);
    if (q.rowCount !== 1) throw new LaunchError("This learning platform is not registered with SmartCase.", 403);
    const platform = q.rows[0];
    const state = random();
    const nonce = random();
    await db.query("INSERT INTO oidc_states (state, nonce, platform_id) VALUES ($1,$2,$3)", [
      state,
      nonce,
      platform.id,
    ]);
    const url = new URL(platform.auth_login_url);
    const p: Record<string, string> = {
      scope: "openid",
      response_type: "id_token",
      response_mode: "form_post",
      prompt: "none",
      client_id: platform.client_id,
      redirect_uri: `${config.publicBaseUrl}/lti/launch`,
      login_hint,
      state,
      nonce,
    };
    if (lti_message_hint) p.lti_message_hint = lti_message_hint;
    if (target_link_uri) p.target_link_uri = target_link_uri;
    for (const [k, v] of Object.entries(p)) url.searchParams.set(k, v);
    return reply.redirect(url.toString(), 302);
  };
  app.get("/lti/login", async (req, reply) => login(req.query as Record<string, string>, reply));
  app.post("/lti/login", async (req, reply) => login(req.body as Record<string, string>, reply));

  // Step 2: authentication response carrying the id_token.
  app.post("/lti/launch", async (req, reply) => {
    const { id_token, state } = (req.body ?? {}) as Record<string, string>;
    if (!id_token || !state) throw new LaunchError("Missing id_token or state.");
    const claims = await validateLaunch(db, id_token, state);
    const result = await establishSession(db, claims, cases);
    reply.type("text/html");
    // Token handed to the single page app through sessionStorage, so the
    // service works inside LMS iframes where third party cookies are blocked.
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Opening SmartCase</title></head><body>
<p>Opening SmartCase&hellip;</p><script>sessionStorage.setItem("sc_token", ${JSON.stringify(result.token)});location.replace("/app/");</script></body></html>`;
  });
}

export async function validateLaunch(db: Db, idToken: string, state: string): Promise<JWTPayload> {
  const s = await db.query(
    `UPDATE oidc_states SET used_at = now()
       WHERE state=$1 AND used_at IS NULL AND created_at > now() - ($2 || ' minutes')::interval
       RETURNING *`,
    [state, String(config.oidcStateMinutes)],
  );
  if (s.rowCount !== 1) throw new LaunchError("The launch has expired or was already used. Please launch again from your course.", 401);
  const stateRow = s.rows[0];

  let unverified: JWTPayload;
  try {
    unverified = decodeJwt(idToken);
  } catch {
    throw new LaunchError("Malformed id_token.", 401);
  }
  const aud = Array.isArray(unverified.aud) ? unverified.aud : [unverified.aud];
  const p = await db.query("SELECT * FROM lti_platforms WHERE id=$1", [stateRow.platform_id]);
  const platform = p.rows[0];
  if (unverified.iss !== platform.issuer || !aud.includes(platform.client_id))
    throw new LaunchError("Issuer or audience does not match the login request.", 401);

  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(idToken, jwksFor(platform.jwks_url), {
      issuer: platform.issuer,
      audience: platform.client_id,
      algorithms: ["RS256"],
      clockTolerance: 30,
      maxTokenAge: "10m",
    }));
  } catch (e) {
    throw new LaunchError(`id_token signature or timing invalid (${(e as Error).message}).`, 401);
  }
  if (aud.length > 1 && payload.azp !== platform.client_id) throw new LaunchError("azp does not match client.", 401);
  if (payload.nonce !== stateRow.nonce) throw new LaunchError("Nonce mismatch.", 401);
  if (payload[`${LTI}version`] !== "1.3.0") throw new LaunchError("Unsupported LTI version.");
  const deployment = payload[`${LTI}deployment_id`] as string;
  if (!platform.deployment_ids.includes(deployment)) throw new LaunchError("Unknown deployment.", 403);
  if (!payload.sub) throw new LaunchError("Anonymous launches are not supported.", 403);
  return { ...payload, _platform_id: platform.id, _tenant_id: platform.tenant_id };
}

export async function establishSession(db: Db, claims: JWTPayload, cases: Map<string, CaseEnvelope>) {
  const tenantId = claims._tenant_id as string;
  const platformId = claims._platform_id as string;
  const t = await db.query(
    "SELECT * FROM tenants WHERE id=$1 AND status='active' AND current_date BETWEEN licence_starts AND licence_ends",
    [tenantId],
  );
  if (t.rowCount !== 1) throw new LaunchError("Your institution's SmartCase licence is not active. Please contact your module leader.", 403);

  const messageType = claims[`${LTI}message_type`];
  const context = claims[`${LTI}context`] as { id: string; title?: string } | undefined;
  if (!context?.id) throw new LaunchError("SmartCase must be launched from within a course.");
  const role = mapRole(claims[`${LTI}roles`]);

  let deepLink: Record<string, unknown> | null = null;
  let resourceLinkId: string | null = null;
  if (messageType === "LtiDeepLinkingRequest") {
    if (role !== "instructor") throw new LaunchError("Only instructors can add SmartCase activities.", 403);
    const settings = claims[`${DL}deep_linking_settings`] as Record<string, unknown>;
    if (!settings?.deep_link_return_url) throw new LaunchError("Missing deep linking settings.");
    deepLink = {
      return_url: settings.deep_link_return_url,
      data: settings.data ?? null,
      deployment_id: claims[`${LTI}deployment_id`],
      issuer: claims.iss,
      client_id: Array.isArray(claims.aud) ? claims.aud[0] : claims.aud,
    };
  } else if (messageType === "LtiResourceLinkRequest") {
    const link = claims[`${LTI}resource_link`] as { id: string } | undefined;
    if (!link?.id) throw new LaunchError("Missing resource link.");
    resourceLinkId = link.id;
  } else {
    throw new LaunchError(`Unsupported message type ${String(messageType)}.`);
  }

  const token = random();
  await tx(db, async (c) => {
    const course = await c.query(
      `INSERT INTO courses (tenant_id, platform_id, lti_context_id, title) VALUES ($1,$2,$3,$4)
       ON CONFLICT (platform_id, lti_context_id) DO UPDATE SET title = EXCLUDED.title RETURNING id`,
      [tenantId, platformId, context.id, context.title ?? null],
    );
    const user = await c.query(
      `INSERT INTO users (tenant_id, platform_id, lti_sub) VALUES ($1,$2,$3)
       ON CONFLICT (platform_id, lti_sub) DO UPDATE SET lti_sub = EXCLUDED.lti_sub RETURNING id`,
      [tenantId, platformId, claims.sub],
    );
    const courseId = course.rows[0].id;
    const userId = user.rows[0].id;

    // A link created by deep linking carries the chosen case as a custom claim.
    const custom = (claims[`${LTI}custom`] ?? {}) as Record<string, string>;
    if (resourceLinkId && custom.case_id && cases.has(custom.case_id)) {
      await c.query(
        `INSERT INTO assignments (tenant_id, course_id, resource_link_id, case_id, case_version, created_by)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (course_id, resource_link_id) DO NOTHING`,
        [tenantId, courseId, resourceLinkId, custom.case_id, cases.get(custom.case_id)!.case_version, role === "instructor" ? userId : null],
      );
    }
    await c.query(
      `INSERT INTO sessions (id, tenant_id, user_id, course_id, platform_id, role, resource_link_id, deep_link, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now() + ($9 || ' hours')::interval)`,
      [hashToken(token), tenantId, userId, courseId, platformId, role, resourceLinkId, deepLink, String(config.sessionHours)],
    );
    await c.query("INSERT INTO audit_log (tenant_id, actor_id, action, detail) VALUES ($1,$2,'launch',$3)", [
      tenantId,
      userId,
      { role, message_type: messageType },
    ]);
  });
  return { token, role };
}

/** Build the signed LtiDeepLinkingResponse returned to the platform. */
export async function deepLinkResponse(keys: ToolKeys, dl: Record<string, any>, c: CaseEnvelope) {
  const jwt = await new SignJWT({
    nonce: random(16),
    [`${LTI}message_type`]: "LtiDeepLinkingResponse",
    [`${LTI}version`]: "1.3.0",
    [`${LTI}deployment_id`]: dl.deployment_id,
    [`${DL}data`]: dl.data ?? undefined,
    [`${DL}content_items`]: [
      {
        type: "ltiResourceLink",
        title: c.metadata.title,
        text: `${c.metadata.module}. About ${c.metadata.duration_minutes} minutes.`,
        url: `${config.publicBaseUrl}/lti/launch`,
        custom: { case_id: c.case_id },
      },
    ],
  })
    .setProtectedHeader({ alg: "RS256", kid: keys.kid, typ: "JWT" })
    .setIssuer(dl.client_id)
    .setAudience(dl.issuer)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(keys.privateKey);
  return { return_url: dl.return_url as string, jwt };
}
