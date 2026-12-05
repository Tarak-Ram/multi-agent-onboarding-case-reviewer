import type { AgentFinding, Check, DocumentType, Severity, SpecialistName } from "@onboarding/shared";

/** Risk points a failed check adds. */
const POINTS: Record<Severity, number> = { INFO: 0, LOW: 0, MEDIUM: 25, HIGH: 40, CRITICAL: 100 };
const MAX_SCORE = 100;

export const DOCUMENT_LABEL: Record<DocumentType, string> = {
  ID_PROOF: "ID proof",
  ADDRESS_PROOF: "Address proof",
  INCOME_PROOF: "Income proof",
  COMPANY_REGISTRATION: "Company registration"
};

export const isoDay = (date: Date): string => date.toISOString().slice(0, 10);

interface Rule extends Omit<Check, "message"> {
  pass: string;
  fail: string;
}

/** `severity` is what the check is worth if it fails; it is set on passed checks too. */
export const check = ({ pass, fail, ...rest }: Rule): Check => ({ ...rest, message: rest.passed ? pass : fail });

export const isCriticalFailure = (c: Check): boolean => !c.passed && c.severity === "CRITICAL";

export function toFinding(agent: SpecialistName, checks: Check[]): AgentFinding {
  const failed = checks.filter((c) => !c.passed);
  const blocking = failed.some((c) => c.severity === "HIGH" || c.severity === "CRITICAL");
  return {
    agent,
    status: blocking ? "FAIL" : failed.length > 0 ? "WARN" : "PASS",
    score: Math.min(MAX_SCORE, failed.reduce((total, c) => total + POINTS[c.severity], 0)),
    checks,
    summary:
      failed.length > 0 ? `${failed.length} of ${checks.length} checks failed` : `All ${checks.length} checks passed`
  };
}
