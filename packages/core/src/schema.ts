import { z } from "zod";

/**
 * CaseEnvelope v1. One common envelope, with format specific payload and
 * assessment blocks. `assessment` and `faculty_notes` are server only and are
 * stripped from every learner bundle (see content.ts).
 */

export const EVIDENCE_LABELS = [
  "published_observation",
  "derived_calculation",
  "scenario_assumption",
  "simulation_output",
] as const;

const evidence = z.object({
  claim_id: z.string(),
  statement: z.string(),
  label: z.enum(EVIDENCE_LABELS),
  source: z.string().optional(),
  locator: z.string().optional(),
  url: z.string().url().optional(),
  reference_period: z.string().optional(),
  retrieval_date: z.string().optional(),
  licence: z.string().optional(),
  formula: z.string().optional(),
});

const assumption = z.object({
  id: z.string(),
  statement: z.string(),
  rationale: z.string().optional(),
});

const metadata = z.object({
  title: z.string(),
  geography: z.string(),
  module: z.string(),
  level: z.string(),
  duration_minutes: z.number().int().positive(),
  learning_outcomes: z.array(z.string()).min(1),
  theory_lenses: z.array(z.string()),
});

const publication = z.object({
  editorial_status: z.enum(["draft", "in_review", "verified", "withdrawn"]),
  review_date: z.string(),
  rights_statement: z.string(),
  doi: z.string().nullable(),
});

// ---------- AI audit ----------
export const auditPayload = z.object({
  brief: z.array(z.string()).min(1),
  memo: z.object({ to: z.string(), from: z.string(), subject: z.string() }),
  spans: z.array(z.object({ id: z.number().int().positive(), text: z.string() })).min(4),
  categories: z.array(z.object({ id: z.string(), label: z.string() })).min(2),
  max_selections: z.number().int().positive(),
  correction_max_chars: z.number().int().positive().default(400),
});

export const auditAssessment = z.object({
  scoring_version: z.string(),
  key: z.array(z.object({ span: z.number().int(), category: z.string(), note: z.string() })),
  points: z.object({ locate: z.number(), category: z.number() }),
  manual_max: z.number(),
  feedback_release: z.enum(["on_submit", "after_marking"]),
});

// ---------- Decision sprint ----------
const metrics = z.object({ budget: z.number(), velocity: z.number(), trust: z.number() });

export const sprintPayload = z.object({
  intro: z.array(z.string()).min(1),
  metric_labels: z.object({ budget: z.string(), velocity: z.string(), trust: z.string() }),
  metric_notes: z.string(),
  initial: metrics,
  stages: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        narrative: z.string(),
        options: z
          .array(z.object({ id: z.string(), label: z.string(), effects: metrics }))
          .min(2),
      }),
    )
    .min(1),
  justification_max_chars: z.number().int().positive().default(800),
});

export const sprintAssessment = z.object({
  scoring_version: z.string(),
  cap: z.object({ velocity: z.number(), trust: z.number() }),
  failure_priority: z.array(z.enum(["trust", "velocity", "budget"])),
  endings: z.object({
    resilient: z.object({ min_budget: z.number(), min_velocity: z.number(), min_trust: z.number() }),
    fragile_below: z.number(),
  }),
  ending_labels: z.record(z.string()),
  ending_points: z.record(z.number()),
  auto_max: z.number(),
  manual_max: z.number(),
  feedback_release: z.enum(["on_submit", "after_marking"]),
});

// ---------- Evidence triage ----------
export const triagePayload = z.object({
  dilemma: z.array(z.string()).min(1),
  trays: z.array(z.object({ id: z.string(), label: z.string(), description: z.string() })).min(2),
  cards: z
    .array(z.object({ id: z.string(), title: z.string(), body: z.string(), source: z.string().optional() }))
    .min(4),
  options: z.array(z.object({ id: z.string(), label: z.string() })).min(2),
  budget_total: z.number().positive(),
  budget_currency: z.string(),
  timer_minutes: z.number().int().positive().nullable(),
  justification_max_chars: z.number().int().positive().default(1200),
});

export const triageAssessment = z.object({
  scoring_version: z.string(),
  key: z.record(z.string()),
  points_per_card: z.number(),
  benchmark_allocation: z.record(z.number()),
  manual_max: z.number(),
  feedback_release: z.enum(["on_submit", "after_marking"]),
});

// ---------- Twin region comparison ----------
export const twinPayload = z.object({
  intro: z.array(z.string()).min(1),
  regions: z.array(z.object({ id: z.string(), label: z.string() })).length(2),
  rows: z
    .array(z.object({ id: z.string(), dimension: z.string(), values: z.record(z.string()) }))
    .min(2),
  strategies: z.array(z.object({ id: z.string(), label: z.string(), description: z.string() })).min(2),
  badges: z.array(z.object({ id: z.string(), label: z.string() })).min(2),
  formula: z.string().optional(),
  analysis_max_chars: z.number().int().positive().default(1500),
});

export const twinAssessment = z.object({
  scoring_version: z.string(),
  key: z.record(z.record(z.string())), // strategy -> region -> badge
  rationale: z.record(z.record(z.string())),
  points_per_prediction: z.number(),
  manual_max: z.number(),
  feedback_release: z.enum(["on_submit", "after_marking"]),
});

const base = {
  schema_version: z.literal("1.0"),
  case_id: z.string().regex(/^[A-Z]{3}-[A-Z]{3}-[A-Z-]+-\d{2}$/),
  case_version: z.number().int().positive(),
  metadata,
  publication,
  evidence: z.array(evidence),
  assumptions: z.array(assumption),
  faculty_notes: z.array(z.string()).default([]),
  access_policy: z.object({ licence_required: z.literal(true) }),
};

export const auditCase = z.object({
  ...base,
  format: z.literal("ai_audit"),
  payload: auditPayload,
  assessment: auditAssessment,
});

export const sprintCase = z.object({
  ...base,
  format: z.literal("decision_sprint"),
  payload: sprintPayload,
  assessment: sprintAssessment,
});

export const triageCase = z.object({
  ...base,
  format: z.literal("evidence_triage"),
  payload: triagePayload,
  assessment: triageAssessment,
});

export const twinCase = z.object({
  ...base,
  format: z.literal("twin_region"),
  payload: twinPayload,
  assessment: twinAssessment,
});

export const caseEnvelope = z.discriminatedUnion("format", [auditCase, sprintCase, triageCase, twinCase]);

export type CaseEnvelope = z.infer<typeof caseEnvelope>;
export type AuditCase = z.infer<typeof auditCase>;
export type SprintCase = z.infer<typeof sprintCase>;
export type TriageCase = z.infer<typeof triageCase>;
export type TwinCase = z.infer<typeof twinCase>;
export type Metrics = z.infer<typeof metrics>;

/** Learner view: everything except assessment and faculty notes. */
export type LearnerCase = Omit<CaseEnvelope, "assessment" | "faculty_notes"> & {
  assessment_summary: AssessmentSummary;
  display_rules?: { cap: { velocity: number; trust: number }; failure_priority: string[] };
};

export interface AssessmentSummary {
  auto_max: number;
  manual_max: number;
  feedback_release: "on_submit" | "after_marking";
}

// ---------- Submissions ----------
export const auditSubmission = z.object({
  selections: z
    .array(
      z.object({
        span: z.number().int().positive(),
        category: z.string(),
        correction: z.string().max(2000),
      }),
    )
    .max(20),
});

export const sprintSubmission = z.object({
  path: z.array(z.string()).max(20),
  justification: z.string().max(4000),
});

export const triageSubmission = z.object({
  placements: z.record(z.string()),
  allocation: z.record(z.number().min(0).max(100)),
  justification: z.string().max(6000),
});

export const twinSubmission = z.object({
  predictions: z.record(z.record(z.string())),
  analysis: z.string().max(8000),
});

export type TriageSubmission = z.infer<typeof triageSubmission>;
export type TwinSubmission = z.infer<typeof twinSubmission>;
export type AuditSubmission = z.infer<typeof auditSubmission>;
export type SprintSubmission = z.infer<typeof sprintSubmission>;
