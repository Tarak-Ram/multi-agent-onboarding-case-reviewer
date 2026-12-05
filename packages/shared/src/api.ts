import { z } from "zod";
import { CustomerType, OnboardingCase } from "./case";
import { AgentManifest, Decision, Recommendation } from "./contracts";
import { AgentName } from "./names";

export const ApiError = z.object({
  code: z.string(), // e.g. "CASE_NOT_FOUND"
  message: z.string(),
  details: z.array(z.object({ path: z.string(), message: z.string() })).optional()
});
export type ApiError = z.infer<typeof ApiError>;

export const ApiFailure = z.object({ ok: z.literal(false), error: ApiError });
export type ApiFailure = z.infer<typeof ApiFailure>;

export const apiSuccess = <T extends z.ZodType>(data: T) => z.object({ ok: z.literal(true), data });

export const apiResponse = <T extends z.ZodType>(data: T) =>
  z.discriminatedUnion("ok", [apiSuccess(data), ApiFailure]);

export type ApiResponse<T> = { ok: true; data: T } | ApiFailure;

export const Mode = z.enum(["HUMAN_APPROVAL_REQUIRED", "REVIEW_ON_EXCEPTION"]);
export type Mode = z.infer<typeof Mode>;

export const CaseStatus = z.enum(["PENDING_REVIEW", "APPROVED", "REJECTED", "IN_MANUAL_REVIEW"]);
export type CaseStatus = z.infer<typeof CaseStatus>;

export const RunStatus = z.enum(["RUNNING", "AWAITING_HUMAN", "COMPLETED", "FAILED"]);
export type RunStatus = z.infer<typeof RunStatus>;

export const StepStatus = z.enum(["STARTED", "SUCCEEDED", "FAILED", "SKIPPED"]);
export type StepStatus = z.infer<typeof StepStatus>;

export const Actor = z.enum(["SYSTEM", "HUMAN"]);
export type Actor = z.infer<typeof Actor>;

export const RunStep = z.object({
  seq: z.number().int().positive(),
  agent: AgentName,
  attempt: z.number().int().nonnegative(),
  status: StepStatus,
  input: z.unknown().optional(),
  output: z.unknown().optional(),
  error: z.string().optional(),
  durationMs: z.number().nonnegative().optional()
});
export type RunStep = z.infer<typeof RunStep>;

export const RunSummary = z.object({
  id: z.string(),
  caseId: z.string(),
  mode: Mode,
  status: RunStatus,
  recommendation: Recommendation.optional(),
  finalDecision: Decision.optional(),
  decidedBy: Actor.optional(),
  overrideReason: z.string().optional(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().optional()
});
export type RunSummary = z.infer<typeof RunSummary>;

export const Run = RunSummary.extend({ steps: z.array(RunStep) });
export type Run = z.infer<typeof Run>;

export const CaseSummary = z.object({
  id: z.string(),
  displayName: z.string(),
  customerType: CustomerType,
  status: CaseStatus
});
export type CaseSummary = z.infer<typeof CaseSummary>;

export const CaseDetail = OnboardingCase.extend({ status: CaseStatus });
export type CaseDetail = z.infer<typeof CaseDetail>;

export const CaseAction = z.object({
  id: z.number().int().positive(),
  caseId: z.string(),
  runId: z.string(),
  decision: Decision,
  actor: Actor,
  policyLevel: z.number().int().min(0).max(3),
  reason: z.string().optional(),
  createdAt: z.iso.datetime()
});
export type CaseAction = z.infer<typeof CaseAction>;

export const CreateRunRequest = z.object({ caseId: z.string().min(1), mode: Mode });
export type CreateRunRequest = z.infer<typeof CreateRunRequest>;

export const DecisionRequest = z.discriminatedUnion("action", [
  // Strict: an APPROVE that also names a decision is ambiguous, so it is refused.
  z.strictObject({ action: z.literal("APPROVE") }),
  z.object({ action: z.literal("OVERRIDE"), decision: Decision, reason: z.string().trim().min(1) })
]);
export type DecisionRequest = z.infer<typeof DecisionRequest>;

export const HealthData = z.object({ status: z.literal("ok") });
export const AgentList = z.array(AgentManifest);
export const CaseList = z.array(CaseSummary);
export const RunHistory = z.array(RunSummary);
