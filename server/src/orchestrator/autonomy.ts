import type { AutonomyPolicy, Decision, Mode, Recommendation } from "@onboarding/shared";

/** Raising the level is a reviewed change to this object. */
export const autonomyPolicy = {
  level: 1,
  autoExecute: { APPROVE: { minConfidence: 0.8 }, REFER: false, REJECT: false },
  auditSampleRate: 0
} satisfies AutonomyPolicy;

export type Gate =
  | { status: "COMPLETED"; finalDecision: Decision; decidedBy: "SYSTEM" }
  | { status: "AWAITING_HUMAN" };

/** May the system settle this recommendation by itself? */
export function applyAutonomy(policy: AutonomyPolicy, mode: Mode, recommendation: Recommendation): Gate {
  const rule = policy.autoExecute[recommendation.decision];
  const allowed =
    mode === "REVIEW_ON_EXCEPTION" &&
    !recommendation.isException &&
    rule !== false &&
    recommendation.confidence >= rule.minConfidence;

  return allowed
    ? { status: "COMPLETED", finalDecision: recommendation.decision, decidedBy: "SYSTEM" }
    : { status: "AWAITING_HUMAN" };
}
