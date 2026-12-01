import {
  auditSubmission,
  sprintSubmission,
  triageSubmission,
  twinSubmission,
  type CaseEnvelope,
  type TriageCase,
  type TriageSubmission,
  type TwinCase,
  type TwinSubmission,
} from "./schema.js";
import type {
  AuditCase,
  AuditSubmission,
  Metrics,
  SprintCase,
  SprintSubmission,
} from "./schema.js";

export class SubmissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubmissionError";
  }
}

// ---------------------------------------------------------------------------
// AI audit
// ---------------------------------------------------------------------------

export interface AuditSpanResult {
  span: number;
  category: string;
  correction: string;
  located: boolean;
  category_correct: boolean;
  points: number;
}

export interface AuditResult {
  format: "ai_audit";
  scoring_version: string;
  auto_score: number;
  auto_max: number;
  manual_max: number;
  spans: AuditSpanResult[];
}

export function auditAutoMax(c: AuditCase): number {
  const n = c.assessment.key.length;
  return n * (c.assessment.points.locate + c.assessment.points.category);
}

/**
 * Official objective score for an AI audit attempt. Only server side code
 * may call this with the full case (it reads the key).
 */
export function scoreAudit(c: AuditCase, sub: AuditSubmission): AuditResult {
  const { payload, assessment } = c;
  if (sub.selections.length === 0) throw new SubmissionError("Select at least one passage.");
  if (sub.selections.length > payload.max_selections)
    throw new SubmissionError(`Select no more than ${payload.max_selections} passages.`);

  const spanIds = new Set(payload.spans.map((s) => s.id));
  const categoryIds = new Set(payload.categories.map((k) => k.id));
  const seen = new Set<number>();
  for (const s of sub.selections) {
    if (!spanIds.has(s.span)) throw new SubmissionError(`Unknown passage ${s.span}.`);
    if (!categoryIds.has(s.category)) throw new SubmissionError(`Unknown category for passage ${s.span}.`);
    if (seen.has(s.span)) throw new SubmissionError(`Passage ${s.span} was selected twice.`);
    if (s.correction.length > payload.correction_max_chars)
      throw new SubmissionError(`Correction for passage ${s.span} is too long.`);
    seen.add(s.span);
  }

  const key = new Map(assessment.key.map((k) => [k.span, k.category]));
  const spans = sub.selections.map((s) => {
    const expected = key.get(s.span);
    const located = expected !== undefined;
    const category_correct = located && expected === s.category;
    const points =
      (located ? assessment.points.locate : 0) + (category_correct ? assessment.points.category : 0);
    return { ...s, correction: s.correction.trim(), located, category_correct, points };
  });

  return {
    format: "ai_audit",
    scoring_version: assessment.scoring_version,
    auto_score: spans.reduce((t, s) => t + s.points, 0),
    auto_max: auditAutoMax(c),
    manual_max: assessment.manual_max,
    spans,
  };
}

// ---------------------------------------------------------------------------
// Decision sprint
// ---------------------------------------------------------------------------

export type SprintEnding =
  | "resilient"
  | "viable"
  | "fragile"
  | "trust_intervention"
  | "velocity_intervention"
  | "budget_intervention";

export interface SprintStep {
  stage: string;
  option: string;
  raw: Metrics;
  after: Metrics;
}

export interface SprintResult {
  format: "decision_sprint";
  scoring_version: string;
  ending: SprintEnding;
  ending_label: string;
  terminated_at_stage: string | null;
  final: Metrics;
  steps: SprintStep[];
  auto_score: number;
  auto_max: number;
  manual_max: number;
}

/**
 * Pure state machine, shared by the server (official) and the browser
 * (provisional display). Effects are learner visible content; only the
 * ending classification and score are official, and only on the server.
 *
 * Rules (verified review, section 5.2): apply effects, then trigger an
 * intervention if any metric is at or below zero (priority trust, velocity,
 * budget), then cap velocity and trust.
 */
export function runSprint(c: SprintCase, path: string[]) {
  const { payload, assessment } = c;
  if (path.length > payload.stages.length) throw new SubmissionError("Too many decisions.");
  let m: Metrics = { ...payload.initial };
  const steps: SprintStep[] = [];
  let failure: "trust" | "velocity" | "budget" | null = null;
  let terminated_at_stage: string | null = null;

  for (let i = 0; i < path.length; i++) {
    const stage = payload.stages[i]!;
    const option = stage.options.find((o) => o.id === path[i]);
    if (!option) throw new SubmissionError(`Unknown option ${path[i]} at ${stage.id}.`);
    const raw: Metrics = {
      budget: round(m.budget + option.effects.budget),
      velocity: round(m.velocity + option.effects.velocity),
      trust: round(m.trust + option.effects.trust),
    };
    for (const key of assessment.failure_priority) {
      if (raw[key] <= 0) {
        failure = key;
        break;
      }
    }
    const after: Metrics = {
      budget: raw.budget,
      velocity: Math.min(raw.velocity, assessment.cap.velocity),
      trust: Math.min(raw.trust, assessment.cap.trust),
    };
    steps.push({ stage: stage.id, option: option.id, raw, after });
    m = after;
    if (failure) {
      terminated_at_stage = stage.id;
      if (i !== path.length - 1) throw new SubmissionError("Decisions continue after an intervention.");
      break;
    }
  }
  const complete = failure !== null || path.length === payload.stages.length;
  return { metrics: m, steps, failure, terminated_at_stage, complete };
}

export function classifySprint(c: SprintCase, m: Metrics, failure: string | null): SprintEnding {
  if (failure) return `${failure}_intervention` as SprintEnding;
  const r = c.assessment.endings.resilient;
  if (m.budget >= r.min_budget && m.velocity >= r.min_velocity && m.trust >= r.min_trust) return "resilient";
  if (m.velocity < c.assessment.endings.fragile_below || m.trust < c.assessment.endings.fragile_below)
    return "fragile";
  return "viable";
}

export function scoreSprint(c: SprintCase, sub: SprintSubmission): SprintResult {
  const run = runSprint(c, sub.path);
  if (!run.complete) throw new SubmissionError("The sprint is not finished yet.");
  if (sub.justification.trim().length === 0) throw new SubmissionError("Add a short justification.");
  if (sub.justification.length > c.payload.justification_max_chars)
    throw new SubmissionError("The justification is too long.");
  const ending = classifySprint(c, run.metrics, run.failure);
  return {
    format: "decision_sprint",
    scoring_version: c.assessment.scoring_version,
    ending,
    ending_label: c.assessment.ending_labels[ending] ?? ending,
    terminated_at_stage: run.terminated_at_stage,
    final: run.metrics,
    steps: run.steps,
    auto_score: c.assessment.ending_points[ending] ?? 0,
    auto_max: c.assessment.auto_max,
    manual_max: c.assessment.manual_max,
  };
}

/** Every structurally possible complete path, honouring early termination. */
export function enumerateSprintPaths(c: SprintCase): string[][] {
  const out: string[][] = [];
  const walk = (prefix: string[]) => {
    const run = runSprint(c, prefix);
    if (run.complete && prefix.length > 0) {
      out.push(prefix);
      return;
    }
    const stage = c.payload.stages[prefix.length]!;
    for (const o of stage.options) walk([...prefix, o.id]);
  };
  walk([]);
  return out;
}

function round(n: number) {
  return Math.round(n * 100) / 100;
}

// ---------------------------------------------------------------------------
// Evidence triage
// ---------------------------------------------------------------------------

export interface TriageResult {
  format: "evidence_triage";
  scoring_version: string;
  auto_score: number;
  auto_max: number;
  manual_max: number;
  cards: { card: string; placed: string; expected: string; correct: boolean }[];
  allocation: Record<string, number>;
  benchmark_allocation: Record<string, number>;
}

export function scoreTriage(c: TriageCase, sub: TriageSubmission): TriageResult {
  const { payload, assessment } = c;
  const trayIds = new Set(payload.trays.map((t) => t.id));
  const cardIds = payload.cards.map((k) => k.id);
  for (const id of cardIds) {
    if (!sub.placements[id]) throw new SubmissionError("Place every evidence card in a tray.");
    if (!trayIds.has(sub.placements[id]!)) throw new SubmissionError(`Unknown tray for card ${id}.`);
  }
  for (const id of Object.keys(sub.placements))
    if (!cardIds.includes(id)) throw new SubmissionError(`Unknown card ${id}.`);
  const optionIds = payload.options.map((o) => o.id);
  const total = optionIds.reduce((t, id) => t + (sub.allocation[id] ?? 0), 0);
  if (Math.abs(total - 100) > 0.01) throw new SubmissionError("The allocation must total 100 per cent.");
  for (const id of Object.keys(sub.allocation))
    if (!optionIds.includes(id)) throw new SubmissionError(`Unknown option ${id}.`);
  if (sub.justification.trim().length === 0) throw new SubmissionError("Add a justification for your allocation.");
  if (sub.justification.length > payload.justification_max_chars) throw new SubmissionError("The justification is too long.");

  const cards = cardIds.map((id) => {
    const expected = assessment.key[id]!;
    const placed = sub.placements[id]!;
    return { card: id, placed, expected, correct: placed === expected };
  });
  const auto_score = cards.filter((k) => k.correct).length * assessment.points_per_card;
  return {
    format: "evidence_triage",
    scoring_version: assessment.scoring_version,
    auto_score,
    auto_max: cardIds.length * assessment.points_per_card,
    manual_max: assessment.manual_max,
    cards,
    allocation: Object.fromEntries(optionIds.map((id) => [id, sub.allocation[id] ?? 0])),
    benchmark_allocation: assessment.benchmark_allocation,
  };
}

// ---------------------------------------------------------------------------
// Twin region comparison
// ---------------------------------------------------------------------------

export interface TwinResult {
  format: "twin_region";
  scoring_version: string;
  auto_score: number;
  auto_max: number;
  manual_max: number;
  predictions: { strategy: string; region: string; predicted: string; expected: string; correct: boolean; rationale: string }[];
}

export function scoreTwin(c: TwinCase, sub: TwinSubmission): TwinResult {
  const { payload, assessment } = c;
  const badgeIds = new Set(payload.badges.map((b) => b.id));
  const predictions: TwinResult["predictions"] = [];
  for (const s of payload.strategies) {
    for (const r of payload.regions) {
      const predicted = sub.predictions[s.id]?.[r.id];
      if (!predicted) throw new SubmissionError("Predict an outcome for every strategy in both regions.");
      if (!badgeIds.has(predicted)) throw new SubmissionError("Unknown outcome badge.");
      const expected = assessment.key[s.id]![r.id]!;
      predictions.push({
        strategy: s.id,
        region: r.id,
        predicted,
        expected,
        correct: predicted === expected,
        rationale: assessment.rationale[s.id]?.[r.id] ?? "",
      });
    }
  }
  if (sub.analysis.trim().length === 0) throw new SubmissionError("Write your comparative analysis.");
  if (sub.analysis.length > payload.analysis_max_chars) throw new SubmissionError("The analysis is too long.");
  return {
    format: "twin_region",
    scoring_version: assessment.scoring_version,
    auto_score: predictions.filter((p) => p.correct).length * assessment.points_per_prediction,
    auto_max: predictions.length * assessment.points_per_prediction,
    manual_max: assessment.manual_max,
    predictions,
  };
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

export type AttemptResult = AuditResult | SprintResult | TriageResult | TwinResult;

export function scoreAttempt(c: CaseEnvelope, submission: unknown): { submission: unknown; result: AttemptResult } {
  switch (c.format) {
    case "ai_audit": {
      const s = auditSubmission.parse(submission);
      return { submission: s, result: scoreAudit(c, s) };
    }
    case "decision_sprint": {
      const s = sprintSubmission.parse(submission);
      return { submission: s, result: scoreSprint(c, s) };
    }
    case "evidence_triage": {
      const s = triageSubmission.parse(submission);
      return { submission: s, result: scoreTriage(c, s) };
    }
    case "twin_region": {
      const s = twinSubmission.parse(submission);
      return { submission: s, result: scoreTwin(c, s) };
    }
  }
}

export function autoMax(c: CaseEnvelope): number {
  switch (c.format) {
    case "ai_audit":
      return auditAutoMax(c);
    case "decision_sprint":
      return c.assessment.auto_max;
    case "evidence_triage":
      return c.payload.cards.length * c.assessment.points_per_card;
    case "twin_region":
      return c.payload.strategies.length * c.payload.regions.length * c.assessment.points_per_prediction;
  }
}
