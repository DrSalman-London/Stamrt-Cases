import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { parseDocument } from "yaml";
import { z } from "zod";
import { assertLearnerSafe, parseCase, toLearnerCase, type CaseEnvelope } from "@smartcase/core";
import { config } from "./config.js";
import type { Db } from "./db.js";

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

const TEMPLATES: Record<string, string> = {
  ai_audit: "AUD-LOG-MYS-01.yaml",
  decision_sprint: "ESC-FIN-NGA-02.yaml",
  evidence_triage: "TRI-HRM-POL-03.yaml",
  twin_region: "TWN-HLT-UK-UAE-04.yaml",
};

function validate(yaml: string, builtIn: Map<string, CaseEnvelope>) {
  try {
    const c = parseCase(yaml, "draft");
    const learner = toLearnerCase(c);
    assertLearnerSafe(learner);
    return { ok: true as const, case: c, preview: learner, builtInClash: builtIn.has(c.case_id) };
  } catch (e) {
    return { ok: false as const, errors: (e as Error).message.replace(/^draft failed validation: /, "").split("; ") };
  }
}

export function registerAuthoring(app: FastifyInstance, db: Db, cases: Map<string, CaseEnvelope>, g: { requireInstructor: Guard }) {
  const builtInIds = new Set(cases.keys());
  const yamlBody = z.object({ yaml: z.string().min(10).max(200_000) });

  // ---------------------------------------------------------- faculty authors
  app.get("/api/author/template", { preHandler: g.requireInstructor }, async (req, reply) => {
    const format = (req.query as any).format as string;
    const file = TEMPLATES[format];
    if (!file) return reply.status(400).send({ error: "Unknown format." });
    const doc = parseDocument(readFileSync(join(config.casesDir, file), "utf8"));
    doc.set("case_id", "CHANGE-ME");
    doc.setIn(["publication", "editorial_status"], "draft");
    return { yaml: doc.toString() };
  });

  app.post("/api/author/validate", { preHandler: g.requireInstructor }, async (req) => {
    const { yaml } = yamlBody.parse(req.body);
    const v = validate(yaml, cases);
    if (!v.ok) return { ok: false, errors: v.errors };
    return {
      ok: !v.builtInClash,
      errors: v.builtInClash ? ["case_id is already used by a SmartCase catalogue case. Choose a new identifier."] : [],
      preview: v.preview,
    };
  });

  app.get("/api/author/cases", { preHandler: g.requireInstructor }, async (req) => {
    const s = req.session!;
    const r = await db.query(
      `SELECT id, case_id, case_version, format, title, status, review_note, updated_at
         FROM authored_cases WHERE tenant_id=$1 AND author_id=$2 ORDER BY updated_at DESC`,
      [s.tenant_id, s.user_id],
    );
    return r.rows;
  });

  app.get("/api/author/cases/:id", { preHandler: g.requireInstructor }, async (req, reply) => {
    const s = req.session!;
    const r = await db.query("SELECT * FROM authored_cases WHERE id=$1 AND tenant_id=$2 AND author_id=$3", [
      (req.params as any).id, s.tenant_id, s.user_id,
    ]);
    if (!r.rowCount) return reply.status(404).send({ error: "Draft not found." });
    return r.rows[0];
  });

  app.post("/api/author/cases", { preHandler: g.requireInstructor }, async (req, reply) => {
    const s = req.session!;
    const { yaml } = yamlBody.parse(req.body);
    const v = validate(yaml, cases);
    if (!v.ok) return reply.status(422).send({ error: "The case does not yet validate.", errors: v.errors });
    if (builtInIds.has(v.case.case_id)) return reply.status(422).send({ error: "That case_id belongs to the SmartCase catalogue." });
    const existing = await db.query("SELECT * FROM authored_cases WHERE case_id=$1 AND case_version=$2", [v.case.case_id, v.case.case_version]);
    const row = existing.rows[0];
    if (row && (row.author_id !== s.user_id || !["draft", "rejected"].includes(row.status)))
      return reply.status(409).send({ error: "That case_id and version are already in use or under review. Increase case_version to revise it." });
    const saved = row
      ? await db.query(
          "UPDATE authored_cases SET source_yaml=$1, title=$2, format=$3, status='draft', updated_at=now() WHERE id=$4 RETURNING id, status",
          [yaml, v.case.metadata.title, v.case.format, row.id],
        )
      : await db.query(
          `INSERT INTO authored_cases (tenant_id, author_id, case_id, case_version, format, title, source_yaml)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, status`,
          [s.tenant_id, s.user_id, v.case.case_id, v.case.case_version, v.case.format, v.case.metadata.title, yaml],
        );
    return reply.status(row ? 200 : 201).send(saved.rows[0]);
  });

  app.post("/api/author/cases/:id/submit", { preHandler: g.requireInstructor }, async (req, reply) => {
    const s = req.session!;
    const r = await db.query(
      `UPDATE authored_cases SET status='submitted', updated_at=now()
        WHERE id=$1 AND tenant_id=$2 AND author_id=$3 AND status IN ('draft','rejected') RETURNING id, status`,
      [(req.params as any).id, s.tenant_id, s.user_id],
    );
    if (!r.rowCount) return reply.status(409).send({ error: "Only drafts can be submitted for review." });
    await db.query("INSERT INTO audit_log (tenant_id, actor_id, action, target) VALUES ($1,$2,'authoring.submitted',$3)", [s.tenant_id, s.user_id, (req.params as any).id]);
    return r.rows[0];
  });

  // ---------------------------------------------------------- SmartCase editorial board
  const requireEditor: Guard = async (req, reply) => {
    const expected = process.env.EDITOR_TOKEN ?? "";
    const given = String(req.headers["x-editor-token"] ?? "");
    const ok = expected.length >= 16 && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
    if (!ok) return reply.status(401).send({ error: "Editorial access only." });
  };

  app.get("/api/editor/queue", { preHandler: requireEditor }, async () => {
    const r = await db.query(
      `SELECT a.id, a.case_id, a.case_version, a.format, a.title, a.status, a.review_note, a.updated_at, t.name AS institution
         FROM authored_cases a JOIN tenants t ON t.id = a.tenant_id
        WHERE a.status IN ('submitted','approved','rejected') ORDER BY a.status='submitted' DESC, a.updated_at DESC`,
    );
    return r.rows;
  });

  app.get("/api/editor/cases/:id", { preHandler: requireEditor }, async (req, reply) => {
    const r = await db.query("SELECT * FROM authored_cases WHERE id=$1", [(req.params as any).id]);
    if (!r.rowCount) return reply.status(404).send({ error: "Not found." });
    const v = validate(r.rows[0].source_yaml, cases);
    return { ...r.rows[0], preview: v.ok ? v.preview : null, errors: v.ok ? [] : v.errors };
  });

  const decision = z.object({ note: z.string().max(4000).default("") });

  app.post("/api/editor/cases/:id/approve", { preHandler: requireEditor }, async (req, reply) => {
    const { note } = decision.parse(req.body ?? {});
    const r = await db.query("SELECT * FROM authored_cases WHERE id=$1 AND status='submitted'", [(req.params as any).id]);
    if (!r.rowCount) return reply.status(409).send({ error: "Only submitted cases can be approved." });
    const doc = parseDocument(r.rows[0].source_yaml);
    doc.setIn(["publication", "editorial_status"], "verified");
    doc.setIn(["publication", "review_date"], new Date().toISOString().slice(0, 10));
    const yaml = doc.toString();
    const c = parseCase(yaml, r.rows[0].case_id);
    await db.query(
      "UPDATE authored_cases SET status='approved', source_yaml=$1, review_note=$2, reviewed_at=now(), updated_at=now() WHERE id=$3",
      [yaml, note, r.rows[0].id],
    );
    await db.query("INSERT INTO audit_log (tenant_id, action, target, detail) VALUES ($1,'editorial.approved',$2,$3)", [r.rows[0].tenant_id, c.case_id, { note }]);
    cases.set(c.case_id, c); // live in the licensed catalogue immediately
    return { ok: true, case_id: c.case_id };
  });

  app.post("/api/editor/cases/:id/reject", { preHandler: requireEditor }, async (req, reply) => {
    const { note } = decision.parse(req.body ?? {});
    if (!note.trim()) return reply.status(422).send({ error: "Explain what the author should change." });
    const r = await db.query(
      "UPDATE authored_cases SET status='rejected', review_note=$1, reviewed_at=now(), updated_at=now() WHERE id=$2 AND status='submitted' RETURNING tenant_id, case_id",
      [note, (req.params as any).id],
    );
    if (!r.rowCount) return reply.status(409).send({ error: "Only submitted cases can be returned." });
    await db.query("INSERT INTO audit_log (tenant_id, action, target, detail) VALUES ($1,'editorial.rejected',$2,$3)", [r.rows[0].tenant_id, r.rows[0].case_id, { note }]);
    return { ok: true };
  });
}
