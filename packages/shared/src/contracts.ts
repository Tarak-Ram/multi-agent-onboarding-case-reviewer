import { z } from "zod";
import { OnboardingCase } from "./case";
import { AgentName, SpecialistName } from "./names";

export const Severity = z.enum(["INFO", "LOW", "MEDIUM", "HIGH", "CRITICAL"]);
export type Severity = z.infer<typeof Severity>;

export const Decision = z.enum(["APPROVE", "REJECT", "REFER"]);
export type Decision = z.infer<typeof Decision>;

export const Check = z.object({
  code: z.string(), // e.g. "DOC_ADDRESS_PROOF_MISSING"
  passed: z.boolean(),
  severity: Severity,
  message: z.string(),
  evidence: z.array(z.string()) // which case fields support it
});
export type Check = z.infer<typeof Check>;

export const AgentFinding = z.object({
  agent: SpecialistName,
  status: z.enum(["PASS", "WARN", "FAIL"]),
  score: z.number().min(0).max(100), // risk points from this agent
  checks: z.array(Check),
  summary: z.string()
});
export type AgentFinding = z.infer<typeof AgentFinding>;

export const Recommendation = z.object({
  decision: Decision,
  confidence: z.number().min(0).max(1),
  reasons: z.array(z.string()).min(1),
  isException: z.boolean() // true: a human must look in REVIEW_ON_EXCEPTION mode
});
export type Recommendation = z.infer<typeof Recommendation>;

export const AgentError = z.object({ agent: SpecialistName, message: z.string() });
export type AgentError = z.infer<typeof AgentError>;

// Agent inputs: parsing strips every field the agent may not read.
export const RiskInput = OnboardingCase.pick({ riskIndicators: true, employment: true });
export type RiskInput = z.infer<typeof RiskInput>;

export const DocumentInput = OnboardingCase.pick({ documents: true, customerType: true });
export type DocumentInput = z.infer<typeof DocumentInput>;

export const IdentityInput = OnboardingCase.pick({
  profile: true,
  identity: true,
  address: true,
  documents: true
});
export type IdentityInput = z.infer<typeof IdentityInput>;

export const RecommendationInput = z.object({
  findings: z.partialRecord(SpecialistName, AgentFinding), // failed or skipped agents are absent
  errors: z.array(AgentError)
});
export type RecommendationInput = z.infer<typeof RecommendationInput>;

export const AgentInputs = {
  RISK: RiskInput,
  DOCUMENT: DocumentInput,
  IDENTITY: IdentityInput,
  RECOMMENDATION: RecommendationInput
} satisfies Record<AgentName, z.ZodObject>;

export const AgentManifest = z.object({
  name: AgentName,
  goal: z.string(),
  reads: z.array(z.string()).min(1), // fields of the agent's input schema
  output: z.enum(["AgentFinding", "Recommendation"]),
  role: z.string() // its place in the workflow
});
export type AgentManifest = z.infer<typeof AgentManifest>;

export const AutoExecuteRule = z.union([z.literal(false), z.object({ minConfidence: z.number().min(0).max(1) })]);
export type AutoExecuteRule = z.infer<typeof AutoExecuteRule>;

export const AutonomyPolicy = z.object({
  level: z.number().int().min(0).max(3),
  autoExecute: z.record(Decision, AutoExecuteRule),
  auditSampleRate: z.number().min(0).max(1)
});
export type AutonomyPolicy = z.infer<typeof AutonomyPolicy>;
