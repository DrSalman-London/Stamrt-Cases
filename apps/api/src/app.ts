import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import formbody from "@fastify/formbody";
import fastifyStatic from "@fastify/static";
import { z } from "zod";
import {
  loadCases,
  parseCase,
  scoreAttempt,
  SubmissionError,
  toLearnerCase,
  assertLearnerSafe,
  type CaseEnvelope,
} from "@smartcase/core";
import { config } from "./config.js";
import { tx, type Db } from "./db.js";
import type { ToolKeys } from "./keys.js";
import { deepLinkResponse, hashToken, LaunchError, registerLti } from "./lti.js";
import { signReceipt, verifyReceipt } from "./receipts.js";
import { registerAuthoring } from "./authoring.js";
import { registerDemoLms } from "./demo-lms.js";

export type { CaseEnvelope };
export interface Session {
  id: string;
  tenant_id: string;
  user_id: string;
  course_id: string;
  role: "learner" | "instructor";
  resource_link_id: string | null;
  deep_link: Record<string, unknown> | null;
}

declare module "fastify" {
  interface FastifyRequest {
    session?: Session;
  }
}

/** Opaque, human readable attempt reference, e.g. SC-7KQ4-M2XD-9H. */
export function newReference() {
  const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // no 0/O, 1/I/L
  const b = randomBytes(10);
  const chars = [...b].map((x) => alphabet[x % alphabet.length]).join("");
  return `SC-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 10)}`;
}

export async function buildApp(db: Db, keys: ToolKeys, opts: { cases?: Map<string, CaseEnvelope> } = {}) {
  const cases = opts.cases ?? loadCases(config.casesDir);
  // Editorially approved faculty cases join the licensed catalogue.
  const approved = await db.query("SELECT case_id, source_yaml FROM authored_cases WHERE status='approved' ORDER BY case_id, case_version");
  for (const row of approved.rows) cases.set(row.case_id, parseCase(row.source_yaml, row.case_id));
  // Defence in depth: refuse to start if any learner bundle would leak a key.
  for (const c of cases.values()) assertLearnerSafe(toLearnerCase(c));

  const app = Fastify({ logger: process.env.NODE_ENV === "test" ? false : { level: "info", redact: ["req.headers.authorization"] } });
  await app.register(formbody);

  app.addHook("onSend", async (_req, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("Cache-Control", "no-store");
  });

  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof LaunchError) return reply.status(err.status).type("text/html").send(errorPage(err.message));
    if (err instanceof SubmissionError) return reply.status(422).send({ error: err.message });
    if (err instanceof z.ZodError) return reply.status(400).send({ error: "Invalid request.", issues: err.issues });
    if ((err as any).statusCode && (err as any).statusCode < 500) return reply.status((err as any).statusCode).send({ error: err.message });
    app.log.error(err);
    return reply.status(500).send({ error: "Something went wrong. Please try again." });
  });

  registerLti(app, db, keys, cases);

  // ---------------------------------------------------------------- auth
  const requireSession = async (req: FastifyRequest, reply: FastifyReply) => {
    const auth = req.headers.authorization ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!token) return reply.status(401).send({ error: "Please launch SmartCase from your course." });
    const r = await db.query(
      `SELECT s.* FROM sessions s JOIN tenants t ON t.id = s.tenant_id
        WHERE s.id=$1 AND s.expires_at > now() AND t.status='active' AND current_date BETWEEN t.licence_starts AND t.licence_ends`,
      [hashToken(token)],
    );
    if (r.rowCount !== 1) return reply.status(401).send({ error: "Your session has ended. Please launch again from your course." });
    req.session = r.rows[0];
  };
  const requireInstructor = async (req: FastifyRequest, reply: FastifyReply) => {
    await requireSession(req, reply);
    if (reply.sent) return;
    if (req.session!.role !== "instructor") return reply.status(403).send({ error: "Instructor access only." });
  };

  /** The assignment bound to this session's resource link, tenant and course scoped. */
  const currentAssignment = async (s: Session) => {
    if (!s.resource_link_id) return null;
    const r = await db.query(
      "SELECT * FROM assignments WHERE tenant_id=$1 AND course_id=$2 AND resource_link_id=$3",
      [s.tenant_id, s.course_id, s.resource_link_id],
    );
    return r.rows[0] ?? null;
  };

  const catalogue = () =>
    [...cases.values()].map((c) => ({
      case_id: c.case_id,
      format: c.format,
      title: c.metadata.title,
      module: c.metadata.module,
      level: c.metadata.level,
      geography: c.metadata.geography,
      duration_minutes: c.metadata.duration_minutes,
    }));

  // ---------------------------------------------------------------- shared
  app.get("/api/me", { preHandler: requireSession }, async (req) => {
    const s = req.session!;
    const meta = await db.query(
      `SELECT t.name AS tenant, t.licence_tier, t.licence_ends, c.title AS course
         FROM tenants t JOIN courses c ON c.tenant_id = t.id WHERE t.id=$1 AND c.id=$2`,
      [s.tenant_id, s.course_id],
    );
    const a = await currentAssignment(s);
    return {
      role: s.role,
      ...meta.rows[0],
      mode: s.deep_link ? "deep_link" : a ? "activity" : "unconfigured",
      assignment: a ? { case_id: a.case_id, case_version: a.case_version, attempt_limit: a.attempt_limit } : null,
    };
  });

  app.get("/api/case", { preHandler: requireSession }, async (req, reply) => {
    const a = await currentAssignment(req.session!);
    if (!a) return reply.status(404).send({ error: "This activity has not been set up yet." });
    const c = cases.get(a.case_id);
    if (!c) return reply.status(404).send({ error: "This case is no longer available." });
    return toLearnerCase(c);
  });

  // ---------------------------------------------------------------- learner
  app.post("/api/attempts", { preHandler: requireSession }, async (req, reply) => {
    const s = req.session!;
    if (s.role !== "learner") return reply.status(403).send({ error: "Instructors preview cases but do not submit attempts." });
    const a = await currentAssignment(s);
    if (!a) return reply.status(404).send({ error: "This activity has not been set up yet." });
    const c = cases.get(a.case_id)!;
    const body = req.body as { submission?: unknown };
    const { submission, result } = scoreAttempt(c, body?.submission);

    const attempt = await tx(db, async (cl) => {
      await cl.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${a.id}:${s.user_id}`]);
      const n = await cl.query("SELECT count(*)::int AS n FROM attempts WHERE assignment_id=$1 AND user_id=$2", [a.id, s.user_id]);
      if (n.rows[0].n >= a.attempt_limit) throw new SubmissionError("You have already submitted this activity.");
      const ins = await cl.query(
        `INSERT INTO attempts (reference, tenant_id, assignment_id, user_id, case_id, case_version, scoring_version,
                               submission, result, auto_score, auto_max, manual_max)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, reference, submitted_at`,
        [newReference(), s.tenant_id, a.id, s.user_id, c.case_id, c.case_version, result.scoring_version,
         submission, result, result.auto_score, result.auto_max, result.manual_max],
      );
      const receipt = await signReceipt(keys, {
        reference: ins.rows[0].reference,
        case_id: c.case_id,
        case_version: c.case_version,
        scoring_version: result.scoring_version,
        submission,
        auto_score: result.auto_score,
        auto_max: result.auto_max,
        submitted_at: ins.rows[0].submitted_at,
        tenant_id: s.tenant_id,
      });
      await cl.query("UPDATE attempts SET receipt=$1 WHERE id=$2", [receipt, ins.rows[0].id]);
      ins.rows[0].receipt = receipt;
      await cl.query("INSERT INTO audit_log (tenant_id, actor_id, action, target) VALUES ($1,$2,'attempt.submitted',$3)", [
        s.tenant_id, s.user_id, ins.rows[0].reference,
      ]);
      const { id: _id, ...out } = ins.rows[0];
      return out;
    });
    return reply.status(201).send(learnerView(c, { ...attempt, result, auto_score: result.auto_score, auto_max: result.auto_max, manual_max: result.manual_max, status: "submitted" }));
  });

  app.get("/api/attempts/mine", { preHandler: requireSession }, async (req) => {
    const s = req.session!;
    const a = await currentAssignment(s);
    if (!a) return [];
    const r = await db.query(
      "SELECT * FROM attempts WHERE assignment_id=$1 AND user_id=$2 AND tenant_id=$3 ORDER BY submitted_at DESC",
      [a.id, s.user_id, s.tenant_id],
    );
    return r.rows.map((row) => learnerView(cases.get(row.case_id)!, row));
  });

  // ---------------------------------------------------------------- instructor
  app.get("/api/instructor/catalogue", { preHandler: requireInstructor }, async () => catalogue());

  app.get("/api/instructor/case", { preHandler: requireInstructor }, async (req, reply) => {
    const a = await currentAssignment(req.session!);
    if (!a) return reply.status(404).send({ error: "No case assigned." });
    return cases.get(a.case_id); // full envelope, including key and faculty notes
  });

  const pick = z.object({ case_id: z.string() });

  app.post("/api/instructor/assignment", { preHandler: requireInstructor }, async (req, reply) => {
    const s = req.session!;
    const { case_id } = pick.parse(req.body);
    const c = cases.get(case_id);
    if (!c) return reply.status(404).send({ error: "Unknown case." });
    if (!s.resource_link_id) return reply.status(400).send({ error: "No activity link to configure." });
    await db.query(
      `INSERT INTO assignments (tenant_id, course_id, resource_link_id, case_id, case_version, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (course_id, resource_link_id) DO NOTHING`,
      [s.tenant_id, s.course_id, s.resource_link_id, c.case_id, c.case_version, s.user_id],
    );
    await db.query("INSERT INTO audit_log (tenant_id, actor_id, action, target) VALUES ($1,$2,'assignment.created',$3)", [s.tenant_id, s.user_id, case_id]);
    return { ok: true };
  });

  app.post("/api/instructor/deep-link", { preHandler: requireInstructor }, async (req, reply) => {
    const s = req.session!;
    if (!s.deep_link) return reply.status(400).send({ error: "This launch is not a content selection request." });
    const { case_id } = pick.parse(req.body);
    const c = cases.get(case_id);
    if (!c) return reply.status(404).send({ error: "Unknown case." });
    await db.query("INSERT INTO audit_log (tenant_id, actor_id, action, target) VALUES ($1,$2,'deep_link.selected',$3)", [s.tenant_id, s.user_id, case_id]);
    return deepLinkResponse(keys, s.deep_link, c);
  });

  app.get("/api/instructor/attempts", { preHandler: requireInstructor }, async (req) => {
    const s = req.session!;
    const a = await currentAssignment(s);
    if (!a) return [];
    const r = await db.query(
      `SELECT reference, status, auto_score, auto_max, manual_score, manual_max, submitted_at, marked_at,
              result->>'ending_label' AS ending_label
         FROM attempts WHERE assignment_id=$1 AND tenant_id=$2 ORDER BY submitted_at`,
      [a.id, s.tenant_id],
    );
    return r.rows;
  });

  const attemptForInstructor = async (s: Session, reference: string) => {
    const r = await db.query(
      `SELECT at.* FROM attempts at JOIN assignments a ON a.id = at.assignment_id
        WHERE at.reference=$1 AND at.tenant_id=$2 AND a.course_id=$3`,
      [reference, s.tenant_id, s.course_id],
    );
    return r.rows[0] ?? null;
  };

  app.get("/api/instructor/attempts/:ref", { preHandler: requireInstructor }, async (req, reply) => {
    const row = await attemptForInstructor(req.session!, (req.params as any).ref);
    if (!row) return reply.status(404).send({ error: "No attempt with that reference in this course." });
    return row;
  });

  const mark = z.object({ manual_score: z.number().min(0), feedback: z.string().max(4000).default("") });

  app.post("/api/instructor/attempts/:ref/mark", { preHandler: requireInstructor }, async (req, reply) => {
    const s = req.session!;
    const row = await attemptForInstructor(s, (req.params as any).ref);
    if (!row) return reply.status(404).send({ error: "No attempt with that reference in this course." });
    const m = mark.parse(req.body);
    if (m.manual_score > Number(row.manual_max)) return reply.status(422).send({ error: `The mark cannot exceed ${row.manual_max}.` });
    await tx(db, async (c) => {
      await c.query(
        "UPDATE attempts SET manual_score=$1, manual_feedback=$2, status='marked', marked_at=now() WHERE id=$3",
        [m.manual_score, m.feedback, row.id],
      );
      await c.query("INSERT INTO audit_log (tenant_id, actor_id, action, target, detail) VALUES ($1,$2,'attempt.marked',$3,$4)", [
        s.tenant_id, s.user_id, row.reference, { from: row.manual_score, to: m.manual_score },
      ]);
    });
    return { ok: true };
  });

  app.get("/api/instructor/export.csv", { preHandler: requireInstructor }, async (req, reply) => {
    const s = req.session!;
    const a = await currentAssignment(s);
    const r = a
      ? await db.query(
          `SELECT reference, case_id, case_version, scoring_version, status, auto_score, auto_max, manual_score, manual_max,
                  result->>'ending_label' AS ending, submitted_at, marked_at
             FROM attempts WHERE assignment_id=$1 AND tenant_id=$2 ORDER BY submitted_at`,
          [a.id, s.tenant_id],
        )
      : { rows: [] as any[] };
    const cols = ["reference", "case_id", "case_version", "scoring_version", "status", "auto_score", "auto_max", "manual_score", "manual_max", "ending", "submitted_at", "marked_at"];
    const cell = (v: unknown) => {
      const t = v instanceof Date ? v.toISOString() : v == null ? "" : String(v);
      return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const csv = [cols.join(","), ...r.rows.map((row) => cols.map((k) => cell(row[k])).join(","))].join("\n");
    reply.header("Content-Disposition", `attachment; filename="smartcase-${a?.case_id ?? "attempts"}.csv"`);
    return reply.type("text/csv").send(csv);
  });

  // ---------------------------------------------------------------- receipts
  // Public: anyone holding a receipt can check that SmartCase issued it and
  // that it matches the stored attempt. Reveals no personal data.
  app.post("/api/receipts/verify", async (req, reply) => {
    const { receipt } = z.object({ receipt: z.string().min(10).max(20000) }).parse(req.body);
    const v = await verifyReceipt(keys, receipt.trim());
    if (!v.valid) return reply.status(200).send({ valid: false, reason: v.reason });
    const r = await db.query("SELECT receipt, status, manual_score, manual_max FROM attempts WHERE reference=$1", [v.claims.reference]);
    const stored = r.rows[0];
    if (!stored || stored.receipt !== receipt.trim()) return { valid: false, reason: "No matching attempt is held by SmartCase." };
    const c = cases.get(v.claims.case_id as string);
    return {
      valid: true,
      reference: v.claims.reference,
      case_id: v.claims.case_id,
      case_title: c?.metadata.title ?? null,
      case_version: v.claims.case_version,
      scoring_version: v.claims.scoring_version,
      auto_score: v.claims.auto_score,
      auto_max: v.claims.auto_max,
      submitted_at: v.claims.submitted_at,
      marking_status: stored.status,
    };
  });

  registerAuthoring(app, db, cases, { requireInstructor });
  if (config.demoLms) await registerDemoLms(app, db);

  // ---------------------------------------------------------------- static app shell
  if (existsSync(config.webDist)) {
    await app.register(fastifyStatic, { root: config.webDist, prefix: "/app/" });
    app.get("/app", async (_req, reply) => reply.redirect("/app/", 302));
  }
  app.get("/", async (_req, reply) =>
    config.demoLms
      ? reply.redirect("/lms/", 302)
      : reply.type("text/html").send(errorPage("SmartCase is opened from your course in Moodle, Canvas or Blackboard.", "SmartCase")),
  );
  app.get("/healthz", async () => ({ ok: true }));
  app.get("/verify", async (_req, reply) => reply.redirect("/app/#/verify", 302));

  return app;
}

/** What a learner may see of an attempt, honouring the case's feedback release policy. */
function learnerView(c: CaseEnvelope, row: any) {
  const release = c.assessment.feedback_release === "on_submit" || row.status === "marked";
  const base = {
    reference: row.reference,
    submitted_at: row.submitted_at,
    status: row.status,
    auto_score: Number(row.auto_score),
    auto_max: Number(row.auto_max),
    manual_max: Number(row.manual_max),
    manual_score: row.manual_score == null ? null : Number(row.manual_score),
    feedback: row.status === "marked" ? row.manual_feedback : null,
    released: release,
    receipt: row.receipt ?? null,
  };
  if (!release) return base;
  return { ...base, result: row.result };
}

function errorPage(message: string, title = "SmartCase") {
  const esc = message.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1rem;color:#1f2328;background:#fff}h1{font-size:1.25rem}</style></head>
<body><h1>${title}</h1><p>${esc}</p></body></html>`;
}
