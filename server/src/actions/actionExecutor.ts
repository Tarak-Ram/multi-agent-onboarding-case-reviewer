import type { CaseStatus, Decision } from "@onboarding/shared";
import type { Repositories } from "../db/repositories";
import { ConflictError } from "../errors";

const STATUS_FOR: Record<Decision, Exclude<CaseStatus, "PENDING_REVIEW">> = {
  APPROVE: "APPROVED",
  REJECT: "REJECTED",
  REFER: "IN_MANUAL_REVIEW"
};

/**
 * The only code that changes a case's status. It decides nothing: it applies the decision already
 * recorded on a COMPLETED run, by the autonomy gate (SYSTEM) or a reviewer (HUMAN), and logs it.
 */
export function executeRunDecision(repos: Repositories, runId: string, policyLevel: number): void {
  repos.transaction(() => {
    const { caseId, status, finalDecision, decidedBy, overrideReason } = repos.runs.get(runId);
    if (status !== "COMPLETED" || !finalDecision || !decidedBy) {
      throw new ConflictError("RUN_NOT_COMPLETED", `Run ${runId} has no decision to execute`);
    }
    repos.cases.setStatus(caseId, STATUS_FOR[finalDecision]);
    repos.actions.insert({
      caseId,
      runId,
      decision: finalDecision,
      actor: decidedBy,
      policyLevel,
      reason: overrideReason
    });
  });
}
