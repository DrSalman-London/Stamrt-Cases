/**
 * Demonstration LMS, mounted at /lms when DEMO_LMS=1. It plays the part of
 * Moodle so that pilot users can experience genuine LTI 1.3 launches (OIDC
 * login, signed id_token, Deep Linking) without an institutional LMS. It is a
 * registered platform like any other and is subject to the same validation.
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { createRemoteJWKSet, jwtVerify, SignJWT } from "jose";
import { config } from "./config.js";
import type { Db } from "./db.js";
import { loadToolKeys } from "./keys.js";

const LTI = "https://purl.imsglobal.org/spec/lti/claim/";
const DL = "https://purl.imsglobal.org/spec/lti-dl/claim/";
export const DEMO_CLIENT_ID = "smartcase-demo";
export const DEMO_DEPLOYMENT = "deployment-1";
export const demoIssuer = () => `${config.publicBaseUrl}/lms`;

const USERS: Record<string, { name: string; roles: string[] }> = {
  "learner-amina": { name: "Amina (learner)", roles: ["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"] },
  "learner-tom": { name: "Tom (learner)", roles: ["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"] },
  "instructor-lee": { name: "Dr Lee (instructor)", roles: ["http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor"] },
};
const COURSE = { id: "course-gsm-301", title: "Global Strategic Management (demonstration course)" };
const DEFAULT_LINKS = [
  { id: "link-audit", title: "Seminar: AI audit, cold chain logistics", case_id: "AUD-LOG-MYS-01" },
  { id: "link-sprint", title: "Seminar: decision sprint, Lagos payment fraud", case_id: "ESC-FIN-NGA-02" },
  { id: "link-triage", title: "Seminar: evidence triage, Warsaw reskilling", case_id: "TRI-HRM-POL-03" },
  { id: "link-twin", title: "Seminar: twin region, Birmingham and Dubai", case_id: "TWN-HLT-UK-UAE-04" },
];

/** Registers the demonstration institution and its platform if absent. */
export async function ensureDemoTenant(db: Db) {
  const iss = demoIssuer();
  const existing = await db.query("SELECT id FROM lti_platforms WHERE issuer=$1 AND client_id=$2", [iss, DEMO_CLIENT_ID]);
  if (existing.rowCount) return;
  const t = await db.query(
    `INSERT INTO tenants (name, licence_tier, licence_starts, licence_ends, max_learners)
     VALUES ('Demonstration University', 'evaluation', current_date - 1, current_date + 365, 150) RETURNING id`,
  );
  await db.query(
    `INSERT INTO lti_platforms (tenant_id, issuer, client_id, deployment_ids, auth_login_url, jwks_url)
     VALUES ($1,$2,$3,ARRAY[$4],$5,$6)`,
    [t.rows[0].id, iss, DEMO_CLIENT_ID, DEMO_DEPLOYMENT, `${iss}/auth`, `${iss}/jwks`],
  );
}

async function links(db: Db) {
  const r = await db.query("SELECT id, title, case_id FROM demo_lms_links ORDER BY position");
  if (r.rowCount) return r.rows;
  for (const l of DEFAULT_LINKS)
    await db.query("INSERT INTO demo_lms_links (id, title, case_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [l.id, l.title, l.case_id]);
  return DEFAULT_LINKS;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const page = (body: string) => `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Demonstration LMS</title><style>
body{font:15px/1.5 system-ui,sans-serif;margin:0;background:#f4f5f7;color:#1d2125}
header{background:#0f6cbf;color:#fff;padding:12px 24px;font-weight:600}
main{max-width:900px;margin:24px auto;padding:0 16px}
.card{background:#fff;border:1px solid #dee2e6;border-radius:8px;padding:16px 20px;margin-bottom:16px}
h1{font-size:22px;margin:0 0 4px} h2{font-size:17px;margin:0 0 8px}
.act{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;border-top:1px solid #eee;padding:10px 0}
.act:first-of-type{border-top:0}
a.btn,button{display:inline-block;padding:6px 12px;border-radius:6px;border:1px solid #0f6cbf;color:#0f6cbf;background:#fff;text-decoration:none;font:inherit;cursor:pointer;margin:2px 0}
a.btn.primary{background:#0f6cbf;color:#fff}
.note{color:#5b6670;font-size:13px}
</style></head><body><header>Demonstration LMS &middot; simulates Moodle for the SmartCase pilot</header><main>${body}</main></body></html>`;

export async function registerDemoLms(app: FastifyInstance, db: Db) {
  await ensureDemoTenant(db);
  const key = await loadToolKeys(config.keysDir, "mock-lms");
  const toolJwks = createRemoteJWKSet(new URL(`${config.publicBaseUrl}/.well-known/jwks.json`));
  const iss = demoIssuer();
  const TOOL = config.publicBaseUrl;

  app.get("/lms", async (_req, reply) => reply.redirect("/lms/", 302));
  app.get("/lms/", async (_req, reply) => {
    const ls = await links(db);
    const buttons = (id: string) =>
      Object.entries(USERS)
        .map(([sub, u]) => `<a class="btn${sub.startsWith("instructor") ? " primary" : ""}" href="/lms/launch?user=${sub}&link=${id}">Open as ${esc(u.name)}</a>`)
        .join(" ");
    const acts = ls
      .map((l: any) => `<div class="act"><div><strong>${esc(l.title)}</strong><div class="note">SmartCase activity &middot; ${esc(l.case_id)}</div></div><div>${buttons(l.id)}</div></div>`)
      .join("");
    reply.type("text/html").send(page(`<div class="card"><h1>${esc(COURSE.title)}</h1>
<p class="note">This page stands in for a university's Moodle course. Each button performs a genuine LTI 1.3 launch into SmartCase: OIDC login, a signed id_token and full server side validation. Learners are identified only by a pseudonymous identifier.</p></div>
<div class="card"><h2>Seminar activities</h2>${acts}</div>
<div class="card"><h2>For instructors</h2><p class="note">Add a case from the licensed catalogue through LTI Deep Linking.</p>
<a class="btn primary" href="/lms/launch?user=instructor-lee&deeplink=1">Add a SmartCase activity</a>
<form method="post" action="/lms/reset" style="display:inline"><button>Restore the four default activities</button></form>
<p class="note">Receipts can be checked at <a href="/verify">the verification page</a>. The editorial board is at <a href="/app/#/editor">/app/#/editor</a>.</p></div>`));
  });

  app.post("/lms/reset", async (_req, reply) => {
    await db.query("DELETE FROM demo_lms_links");
    await links(db);
    reply.redirect("/lms/", 303);
  });

  app.get("/lms/launch", async (req, reply) => {
    const q = req.query as Record<string, string>;
    if (!USERS[q.user!]) return reply.status(400).send("Unknown user");
    const u = new URL(`${TOOL}/lti/login`);
    u.searchParams.set("iss", iss);
    u.searchParams.set("login_hint", q.user!);
    u.searchParams.set("lti_message_hint", q.deeplink ? "deeplink" : q.link!);
    u.searchParams.set("target_link_uri", `${TOOL}/lti/launch`);
    u.searchParams.set("client_id", DEMO_CLIENT_ID);
    reply.redirect(u.toString(), 302);
  });

  app.get("/lms/auth", async (req, reply) => {
    const q = req.query as Record<string, string>;
    if (q.client_id !== DEMO_CLIENT_ID) return reply.status(400).send("unknown client");
    if (q.redirect_uri !== `${TOOL}/lti/launch`) return reply.status(400).send("redirect_uri not registered");
    const user = USERS[q.login_hint!];
    if (!user) return reply.status(400).send("unknown user");
    const deep = q.lti_message_hint === "deeplink";
    const link = deep ? null : (await links(db)).find((l: any) => l.id === q.lti_message_hint);
    if (!deep && !link) return reply.status(404).send("unknown resource link");
    const claims: Record<string, unknown> = {
      nonce: q.nonce,
      [`${LTI}version`]: "1.3.0",
      [`${LTI}deployment_id`]: DEMO_DEPLOYMENT,
      [`${LTI}roles`]: user.roles,
      [`${LTI}context`]: { id: COURSE.id, title: COURSE.title, type: ["http://purl.imsglobal.org/vocab/lis/v2/course#CourseOffering"] },
      [`${LTI}tool_platform`]: { guid: "smartcase-demo-lms", name: "Demonstration LMS", product_family_code: "moodle" },
    };
    if (deep) {
      claims[`${LTI}message_type`] = "LtiDeepLinkingRequest";
      claims[`${DL}deep_linking_settings`] = {
        deep_link_return_url: `${iss}/deep-link-return`,
        accept_types: ["ltiResourceLink"],
        accept_presentation_document_targets: ["iframe", "window"],
        accept_multiple: false,
        data: randomUUID(),
      };
    } else {
      claims[`${LTI}message_type`] = "LtiResourceLinkRequest";
      claims[`${LTI}target_link_uri`] = `${TOOL}/lti/launch`;
      claims[`${LTI}resource_link`] = { id: link.id, title: link.title };
      claims[`${LTI}custom`] = { case_id: link.case_id };
    }
    const idToken = await new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: key.kid, typ: "JWT" })
      .setIssuer(iss)
      .setSubject(q.login_hint!)
      .setAudience(DEMO_CLIENT_ID)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(key.privateKey);
    reply.type("text/html").send(`<!doctype html><html><body><form method="post" action="${esc(q.redirect_uri!)}">
<input type="hidden" name="id_token" value="${esc(idToken)}"><input type="hidden" name="state" value="${esc(q.state ?? "")}"></form>
<script>document.forms[0].submit()</script></body></html>`);
  });

  app.get("/lms/jwks", async () => ({ keys: [key.publicJwk] }));

  app.post("/lms/deep-link-return", async (req, reply) => {
    const jwt = (req.body as Record<string, string>).JWT;
    const { payload } = await jwtVerify(jwt!, toolJwks, { issuer: DEMO_CLIENT_ID, audience: iss });
    for (const it of (payload[`${DL}content_items`] as any[]) ?? []) {
      if (it.type !== "ltiResourceLink") continue;
      await db.query("INSERT INTO demo_lms_links (id, title, case_id) VALUES ($1,$2,$3)", [
        `link-${randomUUID().slice(0, 8)}`, it.title, it.custom?.case_id,
      ]);
    }
    reply.redirect("/lms/", 303);
  });
}
