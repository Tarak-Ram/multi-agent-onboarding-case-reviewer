import {
  Recommendation,
  RecommendationInput,
  SpecialistName,
  type AgentManifest,
  type Decision
} from "@onboarding/shared";
import { z } from "zod";
import type { ExplainInput, LlmClient } from "../llm/LlmClient";
import { withTimeout } from "../withTimeout";
import { AGENT_TIMEOUT_MS, type Agent } from "./agent";
import { isCriticalFailure } from "./checks";

export const LLM_TIMEOUT_MS = 3000; // below the agent timeout, so a slow LLM falls back instead of failing
const ALL_CHECKS_PASSED = "All checks passed";

const REJECT_CONFIDENCE = 0.95;
const REFER_CONFIDENCE = 0.6;
const REFER_SCORE = 60;
const EXCEPTION_BELOW = 0.8;

const LlmReasons = z.array(z.string().trim().min(1)).min(1);

const completedFindings = ({ findings }: RecommendationInput) =>
  SpecialistName.options.flatMap((name) => findings[name] ?? []);

/** Rules only: the LLM never affects the decision or the confidence. */
function decide(input: RecommendationInput): Pick<Recommendation, "decision" | "confidence"> {
  const findings = completedFindings(input);
  if (findings.some((f) => f.checks.some(isCriticalFailure))) {
    return { decision: "REJECT", confidence: REJECT_CONFIDENCE };
  }

  const score = findings.reduce((total, f) => total + f.score, 0);
  const refer =
    input.errors.length > 0 ||
    findings.length < SpecialistName.options.length || // a check that never ran cannot approve
    findings.some((f) => f.status === "FAIL") ||
    score >= REFER_SCORE;

  return refer
    ? { decision: "REFER", confidence: REFER_CONFIDENCE }
    : { decision: "APPROVE", confidence: 1 - score / 100 };
}

/** Any LLM error, timeout or badly shaped answer falls back to the check messages. */
async function explain(llm: LlmClient, input: ExplainInput): Promise<string[]> {
  try {
    return LlmReasons.parse(await withTimeout(llm.explain(input), LLM_TIMEOUT_MS));
  } catch (error) {
    console.warn("LLM explanation failed, using check messages:", error instanceof Error ? error.message : error);
    return input.failedChecks.map((c) => c.message);
  }
}

async function reasonsFor(input: RecommendationInput, decision: Decision, llm: LlmClient): Promise<string[]> {
  const findings = completedFindings(input);
  const failedChecks = findings.flatMap((f) => f.checks.filter((c) => !c.passed));
  const errored = input.errors.map((e) => e.agent);
  // After a CRITICAL early stop the other agents are skipped on purpose, so a REJECT does not list them.
  const notRun =
    decision === "REJECT"
      ? []
      : SpecialistName.options.filter((name) => !input.findings[name] && !errored.includes(name));

  const reasons = [
    ...errored.map((agent) => `Agent ${agent} could not complete`),
    ...notRun.map((agent) => `Agent ${agent} did not run`),
    ...(failedChecks.length > 0 ? await explain(llm, { decision, failedChecks, findings }) : [])
  ];
  return reasons.length > 0 ? reasons : [ALL_CHECKS_PASSED];
}

export const recommendationManifest: AgentManifest = {
  name: "RECOMMENDATION",
  goal: "Combine the findings into one decision with reasons",
  reads: Object.keys(RecommendationInput.shape),
  output: "Recommendation",
  role: "Runs last; rules decide APPROVE, REJECT or REFER and the LLM only words the reasons"
};

export const recommendationAgent: Agent<RecommendationInput, Recommendation> = {
  manifest: recommendationManifest,
  timeoutMs: AGENT_TIMEOUT_MS,
  inputSchema: RecommendationInput,
  outputSchema: Recommendation,

  async run(input, ctx) {
    const { decision, confidence } = decide(input);
    return {
      decision,
      confidence,
      reasons: await reasonsFor(input, decision, ctx.llm),
      isException: decision !== "APPROVE" || confidence < EXCEPTION_BELOW
    };
  }
};
