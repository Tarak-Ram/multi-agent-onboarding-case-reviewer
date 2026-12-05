import { Decision, type DecisionRequest } from "@onboarding/shared";
import { useState, type FormEvent } from "react";

interface Props {
  approves: Decision | undefined; // the decision Approve would apply; absent when the run failed
  disabled: boolean;
  onDecide: (request: DecisionRequest) => void;
}

export function HumanReviewPanel({ approves, disabled, onDecide }: Props) {
  const [decision, setDecision] = useState<Decision>();
  const [reason, setReason] = useState("");
  const ready = decision !== undefined && reason.trim() !== "";

  function override(event: FormEvent) {
    event.preventDefault();
    if (ready) onDecide({ action: "OVERRIDE", decision, reason: reason.trim() });
  }

  return (
    <>
      <h2>Human review</h2>
      {approves ? (
        <button type="button" disabled={disabled} onClick={() => onDecide({ action: "APPROVE" })}>
          Approve recommendation ({approves})
        </button>
      ) : (
        <p>The run failed, so there is nothing to approve. Override to decide the case.</p>
      )}
      <form onSubmit={override}>
        <p>
          <label>
            Override decision{" "}
            <select value={decision ?? ""} onChange={(e) => setDecision(Decision.safeParse(e.target.value).data)}>
              <option value="">Choose...</option>
              {Decision.options.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
        </p>
        <p>
          <label>
            Reason (required)
            <textarea required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        </p>
        <button type="submit" disabled={disabled || !ready}>
          Override
        </button>
      </form>
    </>
  );
}
