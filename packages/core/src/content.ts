import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { caseEnvelope, type CaseEnvelope, type LearnerCase } from "./schema.js";
import { autoMax } from "./scoring.js";

/** Fields that must never appear in anything sent to a learner. */
export const SERVER_ONLY_FIELDS = ["assessment", "faculty_notes", "key"] as const;

export function parseCase(source: string, origin = "case"): CaseEnvelope {
  const raw = parse(source);
  const result = caseEnvelope.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`${origin} failed validation: ${issues}`);
  }
  return result.data;
}

export function loadCases(dir: string): Map<string, CaseEnvelope> {
  const cases = new Map<string, CaseEnvelope>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".yaml")).sort()) {
    const c = parseCase(readFileSync(join(dir, file), "utf8"), file);
    if (cases.has(c.case_id)) throw new Error(`Duplicate case_id ${c.case_id}`);
    if (c.publication.editorial_status !== "verified" && process.env.NODE_ENV === "production")
      continue; // only verified cases are served in production
    cases.set(c.case_id, c);
  }
  return cases;
}

/** Strip assessment keys and faculty notes. */
export function toLearnerCase(c: CaseEnvelope): LearnerCase {
  const { assessment, faculty_notes: _notes, ...rest } = c;
  const out: any = {
    ...rest,
    assessment_summary: {
      auto_max: autoMax(c),
      manual_max: assessment.manual_max,
      feedback_release: assessment.feedback_release,
    },
  };
  if (c.format === "decision_sprint")
    out.display_rules = { cap: c.assessment.cap, failure_priority: c.assessment.failure_priority };
  return out as LearnerCase;
}

/** Recursively assert that no server only field survives in a learner object. */
export function assertLearnerSafe(obj: unknown, path = "$"): void {
  if (Array.isArray(obj)) return obj.forEach((v, i) => assertLearnerSafe(v, `${path}[${i}]`));
  if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) {
      if ((SERVER_ONLY_FIELDS as readonly string[]).includes(k))
        throw new Error(`Learner bundle leaks server only field ${path}.${k}`);
      assertLearnerSafe(v, `${path}.${k}`);
    }
  }
}
