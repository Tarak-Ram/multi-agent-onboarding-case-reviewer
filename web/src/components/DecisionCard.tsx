import type { CaseStatus, Run } from "@onboarding/shared";
import { Fields } from "./Fields";

export function DecisionCard({ run, caseStatus }: { run: Run; caseStatus: CaseStatus }) {
  const { recommendation, finalDecision, decidedBy, overrideReason } = run;

  return (
    <>
      <h2>Decision</h2>
      {recommendation ? (
        <>
          <p>
            <strong>{recommendation.decision}</strong> · confidence {Math.round(recommendation.confidence * 100)}%
          </p>
          <ul>
            {recommendation.reasons.map((reason, index) => (
              <li key={index}>{reason}</li>
            ))}
          </ul>
        </>
      ) : (
        <p className="error">
          No recommendation.
          {run.status === "FAILED" && caseStatus === "PENDING_REVIEW" && " Manual review is needed."}
        </p>
      )}
      <Fields
        title="Outcome"
        values={{
          "Run status": run.status,
          "Case status": caseStatus,
          ...(finalDecision && { "Final decision": `${finalDecision} by ${decidedBy}` }),
          ...(overrideReason && { "Override reason": overrideReason })
        }}
      />
      {run.status === "AWAITING_HUMAN" && caseStatus !== "PENDING_REVIEW" && (
        <p>This case was decided through another run, so this run can no longer be decided.</p>
      )}
    </>
  );
}
