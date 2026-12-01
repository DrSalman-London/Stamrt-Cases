import { describe, expect, it } from "vitest";
import { join } from "node:path";
import {
  loadCases,
  toLearnerCase,
  assertLearnerSafe,
  scoreAudit,
  scoreSprint,
  enumerateSprintPaths,
  SubmissionError,
  type AuditCase,
  type SprintCase,
} from "../src/index.js";

const cases = loadCases(join(import.meta.dirname, "../../../content/cases"));
const audit = cases.get("AUD-LOG-MYS-01") as AuditCase;
const sprint = cases.get("ESC-FIN-NGA-02") as SprintCase;

describe("content", () => {
  it("loads and validates both MVP cases", () => {
    expect(audit.format).toBe("ai_audit");
    expect(sprint.format).toBe("decision_sprint");
    expect(audit.payload.spans).toHaveLength(12);
  });

  it("never leaks keys or faculty notes into learner bundles", () => {
    for (const c of cases.values()) {
      const learner = toLearnerCase(c);
      expect(() => assertLearnerSafe(learner)).not.toThrow();
      expect(JSON.stringify(learner)).not.toContain("empirical_distortion\",\"note");
      expect(JSON.stringify(learner)).not.toContain("faculty_notes");
    }
  });

  it("assertLearnerSafe catches a leak", () => {
    expect(() => assertLearnerSafe({ payload: { key: [] } })).toThrow(/key/);
  });
});

describe("AI audit scoring", () => {
  const perfect = {
    selections: [
      { span: 3, category: "empirical_distortion", correction: "Exposure is not substitution." },
      { span: 6, category: "regulatory_blind_spot", correction: "Check transfer rules." },
      { span: 9, category: "financial_fallacy", correction: "Upper bound only." },
      { span: 12, category: "operational_assumption", correction: "Pilot exceptions first." },
    ],
  };

  it("awards 60 of 60 objective points for a perfect audit", () => {
    const r = scoreAudit(audit, perfect);
    expect(r.auto_score).toBe(60);
    expect(r.auto_max).toBe(60);
    expect(r.manual_max).toBe(40);
  });

  it("awards location points without category points", () => {
    const r = scoreAudit(audit, {
      selections: [{ span: 3, category: "regulatory_blind_spot", correction: "x" }],
    });
    expect(r.auto_score).toBe(10);
  });

  it("awards nothing for a sound passage", () => {
    const r = scoreAudit(audit, { selections: [{ span: 1, category: "empirical_distortion", correction: "x" }] });
    expect(r.auto_score).toBe(0);
  });

  it("rejects more than four selections, duplicates and unknown ids", () => {
    const five = { selections: [1, 2, 3, 4, 5].map((span) => ({ span, category: "empirical_distortion", correction: "" })) };
    expect(() => scoreAudit(audit, five)).toThrow(SubmissionError);
    expect(() =>
      scoreAudit(audit, { selections: [3, 3].map((span) => ({ span, category: "empirical_distortion", correction: "" })) }),
    ).toThrow(/twice/);
    expect(() => scoreAudit(audit, { selections: [{ span: 99, category: "empirical_distortion", correction: "" }] })).toThrow();
    expect(() => scoreAudit(audit, { selections: [{ span: 3, category: "nope", correction: "" }] })).toThrow();
  });
});

describe("decision sprint", () => {
  it("reproduces the review's worked path 1B 2B 3A 4A 5A", () => {
    const r = scoreSprint(sprint, { path: ["1B", "2B", "3A", "4A", "5A"], justification: "Because." });
    expect(r.final).toEqual({ budget: 8.5, velocity: 100, trust: 100 });
    expect(r.ending).toBe("resilient");
    expect(r.auto_score).toBe(60);
  });

  it("has 72 structural sequences when early termination is ignored", () => {
    const n = sprint.payload.stages.reduce((t, s) => t * s.options.length, 1);
    expect(n).toBe(72);
  });

  it("enumerates every reachable path and finds exactly the four ending types the review reports", () => {
    const paths = enumerateSprintPaths(sprint);
    const endings = new Set(paths.map((p) => scoreSprint(sprint, { path: p, justification: "x" }).ending));
    expect([...endings].sort()).toEqual(["fragile", "resilient", "trust_intervention", "viable"]);
    expect(paths.length).toBeLessThanOrEqual(72);
  });

  it("terminates immediately when trust collapses", () => {
    // 1C (-25 trust) then 2A (-20) then 3B (-35): 70-25-20-35 = -10
    const r = scoreSprint(sprint, { path: ["1C", "2A", "3B"], justification: "x" });
    expect(r.ending).toBe("trust_intervention");
    expect(r.terminated_at_stage).toBe("S3");
  });

  it("rejects unfinished sprints, decisions after an intervention and empty justifications", () => {
    expect(() => scoreSprint(sprint, { path: ["1B"], justification: "x" })).toThrow(/not finished/);
    expect(() => scoreSprint(sprint, { path: ["1C", "2A", "3B", "4A"], justification: "x" })).toThrow(/after an intervention/);
    expect(() => scoreSprint(sprint, { path: ["1B", "2B", "3A", "4A", "5A"], justification: "  " })).toThrow();
  });
});

import { scoreTriage, scoreTwin, scoreAttempt, type TriageCase, type TwinCase } from "../src/index.js";
const triage = cases.get("TRI-HRM-POL-03") as TriageCase;
const twin = cases.get("TWN-HLT-UK-UAE-04") as TwinCase;

describe("evidence triage", () => {
  const perfect = { ...triage.assessment.key };
  it("awards 40 of 40 for a perfect sort and records the allocation", () => {
    const r = scoreTriage(triage, { placements: perfect, allocation: { A: 25, B: 65, C: 10 }, justification: "x" });
    expect(r.auto_score).toBe(40);
    expect(r.auto_max).toBe(40);
    expect(r.manual_max).toBe(60);
  });
  it("requires every card placed and the allocation to total 100", () => {
    const { "01": _, ...missing } = perfect;
    expect(() => scoreTriage(triage, { placements: missing, allocation: { A: 25, B: 65, C: 10 }, justification: "x" })).toThrow(/every/);
    expect(() => scoreTriage(triage, { placements: perfect, allocation: { A: 50, B: 65, C: 10 }, justification: "x" })).toThrow(/100/);
  });
  it("has four signals, three noise cards and three traps", () => {
    const counts: Record<string, number> = {};
    for (const v of Object.values(triage.assessment.key)) counts[v] = (counts[v] ?? 0) + 1;
    expect(counts).toEqual({ signal: 4, noise: 3, trap: 3 });
  });
});

describe("twin region", () => {
  it("scores four predictions at 10 points each", () => {
    const r = scoreTwin(twin, { predictions: twin.assessment.key, analysis: "x" });
    expect(r.auto_score).toBe(40);
    expect(r.auto_max).toBe(40);
  });
  it("requires a prediction for every cell", () => {
    expect(() => scoreTwin(twin, { predictions: { s1: { bham: "admin_scope" } }, analysis: "x" })).toThrow();
  });
});

describe("dispatcher", () => {
  it("validates and scores every format", () => {
    expect(scoreAttempt(sprint, { path: ["1B", "2B", "3A", "4A", "5A"], justification: "x" }).result.auto_score).toBe(60);
    expect(() => scoreAttempt(audit, { nonsense: true })).toThrow();
  });
});
