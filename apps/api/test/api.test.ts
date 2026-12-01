/**
 * Integration tests: a real PostgreSQL database, a real HTTP JWKS endpoint for
 * a simulated LMS, and genuine signed LTI 1.3 launches.
 * Requires TEST_DATABASE_URL (defaults to the local smartcase_test database).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { exportJWK, generateKeyPair, SignJWT, type KeyLike } from "jose";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../src/app.js";
import { createDb, migrate, type Db } from "../src/db.js";
import { loadToolKeys } from "../src/keys.js";

process.env.NODE_ENV = "test";
process.env.EDITOR_TOKEN = "test-editor-token-0123456789";
const LTI = "https://purl.imsglobal.org/spec/lti/claim/";
const DL = "https://purl.imsglobal.org/spec/lti-dl/claim/";

let db: Db;
let app: FastifyInstance;
let jwksServer: FastifyInstance;
let platformKey: KeyLike;
let ISS = "";
let ISS2 = "";

async function resetDb(d: Db) {
  await d.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(d);
}

async function addTenant(issuer: string, opts: { ends?: string } = {}) {
  const t = await db.query(
    `INSERT INTO tenants (name, licence_tier, licence_starts, licence_ends) VALUES ($1,'department', current_date - 1, ${opts.ends ?? "current_date + 30"}) RETURNING id`,
    [issuer],
  );
  await db.query(
    `INSERT INTO lti_platforms (tenant_id, issuer, client_id, deployment_ids, auth_login_url, jwks_url)
     VALUES ($1,$2,'client-1',ARRAY['dep-1'],$3,$4)`,
    [t.rows[0].id, issuer, `${issuer}/auth`, `${jwksUrl}/jwks`],
  );
  return t.rows[0].id as string;
}
let jwksUrl = "";

interface LaunchOpts {
  iss?: string;
  sub: string;
  role: "learner" | "instructor";
  link?: string;
  caseId?: string;
  deepLink?: boolean;
  tamperNonce?: boolean;
  course?: string;
}

async function launch(o: LaunchOpts): Promise<{ status: number; token?: string; body: string }> {
  const iss = o.iss ?? ISS;
  const login = await app.inject({
    method: "GET",
    url: `/lti/login?iss=${encodeURIComponent(iss)}&login_hint=${o.sub}&client_id=client-1&target_link_uri=x`,
  });
  expect(login.statusCode).toBe(302);
  const redirect = new URL(login.headers.location as string);
  const state = redirect.searchParams.get("state")!;
  const nonce = o.tamperNonce ? "wrong" : redirect.searchParams.get("nonce")!;
  const claims: Record<string, unknown> = {
    nonce,
    [`${LTI}version`]: "1.3.0",
    [`${LTI}deployment_id`]: "dep-1",
    [`${LTI}roles`]: [
      o.role === "instructor"
        ? "http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor"
        : "http://purl.imsglobal.org/vocab/lis/v2/membership#Learner",
    ],
    [`${LTI}context`]: { id: o.course ?? "course-1", title: "Course" },
  };
  if (o.deepLink) {
    claims[`${LTI}message_type`] = "LtiDeepLinkingRequest";
    claims[`${DL}deep_linking_settings`] = { deep_link_return_url: `${iss}/return`, accept_types: ["ltiResourceLink"], data: "opaque" };
  } else {
    claims[`${LTI}message_type`] = "LtiResourceLinkRequest";
    claims[`${LTI}resource_link`] = { id: o.link ?? "link-1" };
    if (o.caseId) claims[`${LTI}custom`] = { case_id: o.caseId };
  }
  const idToken = await new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "p1" })
    .setIssuer(iss)
    .setSubject(o.sub)
    .setAudience("client-1")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(platformKey);
  const res = await app.inject({ method: "POST", url: "/lti/launch", payload: { id_token: idToken, state } });
  const m = res.body.match(/sessionStorage\.setItem\("sc_token", "([^"]+)"\)/);
  return { status: res.statusCode, token: m?.[1], body: res.body };
}

const api = (token: string | undefined, method: "GET" | "POST", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });

beforeAll(async () => {
  db = createDb(process.env.TEST_DATABASE_URL ?? "postgres://smartcase:smartcase@localhost:5432/smartcase_test");
  await resetDb(db);
  const kp = await generateKeyPair("RS256", { extractable: true });
  platformKey = kp.privateKey;
  const pub = { ...(await exportJWK(kp.publicKey)), kid: "p1", alg: "RS256", use: "sig" };
  jwksServer = Fastify();
  jwksServer.get("/jwks", async () => ({ keys: [pub] }));
  await jwksServer.listen({ port: 0, host: "127.0.0.1" });
  const addr = jwksServer.server.address() as { port: number };
  jwksUrl = `http://127.0.0.1:${addr.port}`;
  ISS = "https://lms.one.example";
  ISS2 = "https://lms.two.example";
  await addTenant(ISS);
  await addTenant(ISS2);
  const keys = await loadToolKeys(mkdtempSync(join(tmpdir(), "sc-keys-")));
  app = await buildApp(db, keys);
});

afterAll(async () => {
  await app?.close();
  await jwksServer?.close();
  await db?.end();
});

describe("LTI 1.3 launch security", () => {
  it("accepts a valid signed launch and creates a session", async () => {
    const r = await launch({ sub: "s1", role: "learner", caseId: "AUD-LOG-MYS-01" });
    expect(r.status).toBe(200);
    const me = await api(r.token, "GET", "/api/me");
    expect(me.json()).toMatchObject({ role: "learner", mode: "activity" });
  });

  it("rejects a nonce mismatch", async () => {
    const r = await launch({ sub: "s1", role: "learner", caseId: "AUD-LOG-MYS-01", tamperNonce: true });
    expect(r.status).toBe(401);
  });

  it("rejects a replayed state", async () => {
    const login = await app.inject({ method: "GET", url: `/lti/login?iss=${encodeURIComponent(ISS)}&login_hint=s1&client_id=client-1` });
    const state = new URL(login.headers.location as string).searchParams.get("state")!;
    await db.query("UPDATE oidc_states SET used_at = now() WHERE state=$1", [state]);
    const res = await app.inject({ method: "POST", url: "/lti/launch", payload: { id_token: "x.y.z", state } });
    expect(res.statusCode).toBe(401);
  });

  it("rejects an unregistered platform", async () => {
    const res = await app.inject({ method: "GET", url: `/lti/login?iss=https://evil.example&login_hint=x` });
    expect(res.statusCode).toBe(403);
  });

  it("blocks launches when the licence has expired", async () => {
    await db.query("UPDATE tenants SET licence_ends = current_date - 1 WHERE name=$1", [ISS2]);
    const r = await launch({ iss: ISS2, sub: "x", role: "learner", caseId: "AUD-LOG-MYS-01" });
    expect(r.status).toBe(403);
    expect(r.body).toMatch(/licence is not active/);
    await db.query("UPDATE tenants SET licence_ends = current_date + 30 WHERE name=$1", [ISS2]);
  });

  it("requires a session for every API call", async () => {
    expect((await api(undefined, "GET", "/api/me")).statusCode).toBe(401);
    expect((await api("forged", "GET", "/api/case")).statusCode).toBe(401);
  });
});

describe("learner content never includes answer keys", () => {
  for (const id of ["AUD-LOG-MYS-01", "ESC-FIN-NGA-02", "TRI-HRM-POL-03", "TWN-HLT-UK-UAE-04"]) {
    it(id, async () => {
      const r = await launch({ sub: `k-${id}`, role: "learner", caseId: id, link: `key-${id}` });
      const c = await api(r.token, "GET", "/api/case");
      expect(c.statusCode).toBe(200);
      const body = c.json();
      expect(body.assessment).toBeUndefined();
      expect(body.faculty_notes).toBeUndefined();
    });
  }
});

describe("attempts, scoring, receipts and marking", () => {
  let learner: string;
  let instructor: string;
  let reference: string;
  let receipt: string;

  beforeAll(async () => {
    learner = (await launch({ sub: "amina", role: "learner", caseId: "AUD-LOG-MYS-01", link: "audit" })).token!;
    instructor = (await launch({ sub: "lee", role: "instructor", caseId: "AUD-LOG-MYS-01", link: "audit" })).token!;
  });

  it("scores an audit on the server, ignoring any client supplied total", async () => {
    const res = await api(learner, "POST", "/api/attempts", {
      submission: {
        selections: [
          { span: 3, category: "empirical_distortion", correction: "Exposure is not substitution." },
          { span: 6, category: "regulatory_blind_spot", correction: "Check transfer requirements." },
          { span: 9, category: "financial_fallacy", correction: "Upper bound only." },
          { span: 1, category: "operational_assumption", correction: "Wrong." },
        ],
        auto_score: 100,
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.auto_score).toBe(45);
    expect(body.auto_max).toBe(60);
    expect(body.released).toBe(false); // feedback after marking
    expect(body.reference).toMatch(/^SC-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{2}$/);
    reference = body.reference;
    receipt = body.receipt;
  });

  it("enforces the attempt limit", async () => {
    const res = await api(learner, "POST", "/api/attempts", { submission: { selections: [{ span: 3, category: "empirical_distortion", correction: "x" }] } });
    expect(res.statusCode).toBe(422);
  });

  it("verifies a genuine receipt and rejects a tampered one", async () => {
    const ok = await app.inject({ method: "POST", url: "/api/receipts/verify", payload: { receipt } });
    expect(ok.json()).toMatchObject({ valid: true, reference, auto_score: 45 });
    const [h, p, s] = receipt.split(".");
    const claims = JSON.parse(Buffer.from(p!, "base64url").toString());
    claims.auto_score = 60;
    const forged = [h, Buffer.from(JSON.stringify(claims)).toString("base64url"), s].join(".");
    const bad = await app.inject({ method: "POST", url: "/api/receipts/verify", payload: { receipt: forged } });
    expect(bad.json().valid).toBe(false);
  });

  it("keeps learners out of instructor endpoints", async () => {
    expect((await api(learner, "GET", "/api/instructor/attempts")).statusCode).toBe(403);
    expect((await api(learner, "GET", "/api/instructor/case")).statusCode).toBe(403);
  });

  it("lets the instructor see the key, mark the attempt and release feedback", async () => {
    const list = await api(instructor, "GET", "/api/instructor/attempts");
    expect(list.json().map((a: any) => a.reference)).toContain(reference);
    const full = await api(instructor, "GET", "/api/instructor/case");
    expect(full.json().assessment.key).toHaveLength(4);
    expect((await api(instructor, "POST", `/api/instructor/attempts/${reference}/mark`, { manual_score: 41, feedback: "x" })).statusCode).toBe(422);
    const m = await api(instructor, "POST", `/api/instructor/attempts/${reference}/mark`, { manual_score: 32, feedback: "Clear corrections." });
    expect(m.statusCode).toBe(200);
    const mine = await api(learner, "GET", "/api/attempts/mine");
    expect(mine.json()[0]).toMatchObject({ status: "marked", manual_score: 32, released: true, feedback: "Clear corrections." });
    const csv = await api(instructor, "GET", "/api/instructor/export.csv");
    expect(csv.body.split("\n")[1]).toContain(reference);
    const log = await db.query("SELECT * FROM audit_log WHERE action='attempt.marked' AND target=$1", [reference]);
    expect(log.rowCount).toBe(1);
  });

  it("isolates tenants: another institution cannot see or mark the attempt", async () => {
    const other = (await launch({ iss: ISS2, sub: "lee", role: "instructor", caseId: "AUD-LOG-MYS-01", link: "audit" })).token!;
    expect((await api(other, "GET", `/api/instructor/attempts/${reference}`)).statusCode).toBe(404);
    expect((await api(other, "POST", `/api/instructor/attempts/${reference}/mark`, { manual_score: 1 })).statusCode).toBe(404);
    expect((await api(other, "GET", "/api/instructor/attempts")).json()).toHaveLength(0);
  });

  it("isolates courses within a tenant", async () => {
    const otherCourse = (await launch({ sub: "lee", role: "instructor", caseId: "AUD-LOG-MYS-01", link: "audit", course: "course-2" })).token!;
    expect((await api(otherCourse, "GET", `/api/instructor/attempts/${reference}`)).statusCode).toBe(404);
  });
});

describe("all four formats submit end to end", () => {
  it("decision sprint releases the ending on submit", async () => {
    const t = (await launch({ sub: "u-sprint", role: "learner", caseId: "ESC-FIN-NGA-02", link: "sprint" })).token!;
    const r = await api(t, "POST", "/api/attempts", { submission: { path: ["1B", "2B", "3A", "4A", "5A"], justification: "Local validation first." } });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ released: true, auto_score: 60, result: { ending: "resilient", final: { budget: 8.5 } } });
  });

  it("evidence triage", async () => {
    const t = (await launch({ sub: "u-tri", role: "learner", caseId: "TRI-HRM-POL-03", link: "triage" })).token!;
    const placements = { "01": "signal", "02": "signal", "03": "trap", "04": "noise", "05": "signal", "06": "trap", "07": "noise", "08": "signal", "09": "trap", "10": "signal" };
    const r = await api(t, "POST", "/api/attempts", { submission: { placements, allocation: { A: 20, B: 70, C: 10 }, justification: "Reskilling first." } });
    expect(r.statusCode).toBe(201);
    expect(r.json().auto_score).toBe(36);
  });

  it("twin region", async () => {
    const t = (await launch({ sub: "u-twn", role: "learner", caseId: "TWN-HLT-UK-UAE-04", link: "twin" })).token!;
    const predictions = { s1: { bham: "admin_scope", dxb: "admin_scope" }, s2: { bham: "controlled_pilot", dxb: "controlled_pilot" } };
    const r = await api(t, "POST", "/api/attempts", { submission: { predictions, analysis: "Governance differs." } });
    expect(r.statusCode).toBe(201);
    expect(r.json().auto_score).toBe(30);
  });

  it("rejects malformed submissions with a clear message", async () => {
    const t = (await launch({ sub: "u-bad", role: "learner", caseId: "ESC-FIN-NGA-02", link: "sprint" })).token!;
    const r = await api(t, "POST", "/api/attempts", { submission: { path: ["1B"], justification: "x" } });
    expect(r.statusCode).toBe(422);
    expect(r.json().error).toMatch(/not finished/);
  });
});

describe("deep linking and configuration", () => {
  it("returns a signed LtiDeepLinkingResponse for the chosen case", async () => {
    const t = (await launch({ sub: "lee", role: "instructor", deepLink: true })).token!;
    expect((await api(t, "GET", "/api/me")).json().mode).toBe("deep_link");
    const r = await api(t, "POST", "/api/instructor/deep-link", { case_id: "TRI-HRM-POL-03" });
    expect(r.statusCode).toBe(200);
    const { jwt, return_url } = r.json();
    expect(return_url).toBe(`${ISS}/return`);
    const claims = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());
    expect(claims[`${LTI}message_type`]).toBe("LtiDeepLinkingResponse");
    expect(claims[`${DL}content_items`][0].custom.case_id).toBe("TRI-HRM-POL-03");
    expect(claims[`${DL}data`]).toBe("opaque");
  });

  it("forbids learners from deep linking", async () => {
    const r = await launch({ sub: "s1", role: "learner", deepLink: true });
    expect(r.status).toBe(403);
  });

  it("lets an instructor configure an unassigned link", async () => {
    const t = (await launch({ sub: "lee", role: "instructor", link: "blank" })).token!;
    expect((await api(t, "GET", "/api/me")).json().mode).toBe("unconfigured");
    expect((await api(t, "POST", "/api/instructor/assignment", { case_id: "ESC-FIN-NGA-02" })).statusCode).toBe(200);
    expect((await api(t, "GET", "/api/me")).json().assignment.case_id).toBe("ESC-FIN-NGA-02");
  });
});

describe("faculty authoring and editorial approval", () => {
  it("validates, saves, submits, approves and publishes a faculty case", async () => {
    const t = (await launch({ sub: "author", role: "instructor", link: "author-link", caseId: "AUD-LOG-MYS-01" })).token!;
    const tpl = await api(t, "GET", "/api/author/template?format=evidence_triage");
    let yaml: string = tpl.json().yaml;
    const bad = await api(t, "POST", "/api/author/validate", { yaml });
    expect(bad.json().ok).toBe(false); // placeholder id is invalid
    yaml = yaml.replace("CHANGE-ME", "TRI-OPS-KEN-11").replace(/editorial_status: draft/, "editorial_status: in_review");
    const ok = await api(t, "POST", "/api/author/validate", { yaml });
    expect(ok.json()).toMatchObject({ ok: true });
    expect(ok.json().preview.assessment).toBeUndefined();
    const saved = await api(t, "POST", "/api/author/cases", { yaml });
    expect(saved.statusCode).toBe(201);
    const id = saved.json().id;
    expect((await api(t, "POST", `/api/author/cases/${id}/submit`)).json().status).toBe("submitted");

    const editor = { "x-editor-token": "test-editor-token-0123456789" };
    expect((await app.inject({ method: "GET", url: "/api/editor/queue" })).statusCode).toBe(401);
    const queue = await app.inject({ method: "GET", url: "/api/editor/queue", headers: editor });
    expect(queue.json()[0]).toMatchObject({ case_id: "TRI-OPS-KEN-11", status: "submitted" });
    const approve = await app.inject({ method: "POST", url: `/api/editor/cases/${id}/approve`, headers: editor, payload: { note: "Sources checked." } });
    expect(approve.statusCode).toBe(200);
    const cat = await api(t, "GET", "/api/instructor/catalogue");
    expect(cat.json().map((c: any) => c.case_id)).toContain("TRI-OPS-KEN-11");
  });
});
