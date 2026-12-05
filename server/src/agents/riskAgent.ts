import { AgentFinding, RiskInput, type AgentManifest } from "@onboarding/shared";
import { AGENT_TIMEOUT_MS, type Agent } from "./agent";
import { check, toFinding } from "./checks";

// Small fixed lists for synthetic data. "XZ" is a user-assigned ISO code, not a real country.
const HIGH_RISK_COUNTRIES = ["XZ"];
const CASH_INTENSIVE_KEYWORDS = [
  "precious metals",
  "jewel",
  "casino",
  "gambling",
  "money service",
  "currency exchange",
  "pawn",
  "car wash",
  "convenience store",
  "restaurant"
];
const VOLUME_TO_INCOME_LIMIT = 2;

export const riskManifest: AgentManifest = {
  name: "RISK",
  goal: "Score the basic risk signals",
  reads: Object.keys(RiskInput.shape),
  output: "AgentFinding",
  role: "Runs first; a sanctions hit is CRITICAL and stops the run early"
};

export const riskAgent: Agent<RiskInput, AgentFinding> = {
  manifest: riskManifest,
  timeoutMs: AGENT_TIMEOUT_MS,
  inputSchema: RiskInput,
  outputSchema: AgentFinding,

  async run({ riskIndicators, employment }) {
    const { sanctionsHit, isPep, country, expectedMonthlyVolume } = riskIndicators;
    const { annualIncome } = employment;
    const industry = (employment.industry ?? "").toLowerCase();

    return toFinding("RISK", [
      check({
        code: "RISK_SANCTIONS_HIT",
        severity: "CRITICAL",
        passed: !sanctionsHit,
        pass: "No sanctions match.",
        fail: "Sanctions list match.",
        evidence: ["riskIndicators.sanctionsHit"]
      }),
      check({
        code: "RISK_PEP",
        severity: "HIGH",
        passed: !isPep,
        pass: "Not a politically exposed person.",
        fail: "Politically exposed person.",
        evidence: ["riskIndicators.isPep"]
      }),
      check({
        code: "RISK_HIGH_RISK_COUNTRY",
        severity: "HIGH",
        passed: !HIGH_RISK_COUNTRIES.includes(country.trim().toUpperCase()),
        pass: "Country is not high-risk.",
        fail: "Country is on the high-risk list.",
        evidence: ["riskIndicators.country"]
      }),
      check({
        code: "RISK_CASH_INTENSIVE",
        severity: "MEDIUM",
        passed: !CASH_INTENSIVE_KEYWORDS.some((keyword) => industry.includes(keyword)),
        pass: "No cash-intensive business declared.",
        fail: "Business is cash-intensive.",
        evidence: ["employment.industry"]
      }),
      check({
        code: "RISK_VOLUME_ABOVE_INCOME",
        severity: "MEDIUM",
        // No declared income counts as zero, so any expected volume fails.
        passed: expectedMonthlyVolume * 12 <= VOLUME_TO_INCOME_LIMIT * (annualIncome ?? 0),
        pass: "Expected yearly volume is within twice the annual income.",
        fail:
          annualIncome === undefined
            ? "Annual income is missing, so the expected volume cannot be verified."
            : "Expected yearly volume is more than twice the annual income.",
        evidence: ["riskIndicators.expectedMonthlyVolume", "employment.annualIncome"]
      })
    ]);
  }
};
