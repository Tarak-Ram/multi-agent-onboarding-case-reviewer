import type { AgentFinding, Check, Decision } from "@onboarding/shared";

export interface ExplainInput {
  decision: Decision;
  failedChecks: Check[];
  findings: AgentFinding[];
}

export interface LlmClient {
  /** Short reasons, one per line. It may fail: callers must not depend on it. */
  explain(input: ExplainInput): Promise<string[]>;
}
