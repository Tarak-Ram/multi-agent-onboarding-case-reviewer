// The only code that calls agents. It holds the workflow state, order, early stop and run budget.
import {
  DecisionRequest,
  SpecialistName,
  type AgentError,
  type AgentFinding,
  type AutonomyPolicy,
  type CaseDetail,
  type DocumentInput,
  type IdentityInput,
  type Mode,
  type Recommendation,
  type RecommendationInput,
  type RiskInput,
  type Run
} from "@onboarding/shared";
import { executeRunDecision } from "../actions/actionExecutor";
import type { Agent } from "../agents/agent";
import { isCriticalFailure } from "../agents/checks";
import { documentAgent } from "../agents/documentAgent";
import { identityAgent } from "../agents/identityAgent";
import { recommendationAgent } from "../agents/recommendationAgent";
import { riskAgent } from "../agents/riskAgent";
import type { Repositories } from "../db/repositories";
import { ConflictError } from "../errors";
import type { LlmClient } from "../llm/LlmClient";
import { applyAutonomy } from "./autonomy";
import { runAgent } from "./runAgent";

export const RUN_BUDGET_MS = 30_000;

export interface Agents {
  RISK: Agent<RiskInput, AgentFinding>;
  DOCUMENT: Agent<DocumentInput, AgentFinding>;
  IDENTITY: Agent<IdentityInput, AgentFinding>;
  RECOMMENDATION: Agent<RecommendationInput, Recommendation>;
}

export const defaultAgents: Agents = {
  RISK: riskAgent,
  DOCUMENT: documentAgent,
  IDENTITY: identityAgent,
  RECOMMENDATION: recommendationAgent
};

export interface Deps {
  repos: Repositories;
  agents: Agents;
  llm: LlmClient;
  policy: AutonomyPolicy;
  now: () => Date;
}

export interface WorkflowState {
  runId: string;
  caseId: string;
  mode: Mode;
  findings: Partial<Record<SpecialistName, AgentFinding>>; // absent: failed or skipped
  errors: AgentError[];
}

/** Demo only: the named agent throws on its first attempt, so the trace shows a retry. */
function withSimulatedFailure<I, O>(agent: Agent<I, O>, target: SpecialistName | undefined): Agent<I, O> {
  if (agent.manifest.name !== target) return agent;
  return {
    ...agent,
    run: async (input, ctx) => {
      if (ctx.attempt === 1) throw new Error("Simulated failure (demo)");
      return agent.run(input, ctx);
    }
  };
}

/** Runs one review to its end. A case that is already decided cannot be reviewed again. */
export async function reviewCase(caseId: string, mode: Mode, deps: Deps): Promise<Run> {
  const { repos } = deps;
  const onboardingCase = repos.cases.get(caseId);
  if (onboardingCase.status !== "PENDING_REVIEW") {
    throw new ConflictError("CASE_NOT_PENDING_REVIEW", `Case ${caseId} is already ${onboardingCase.status}`);
  }

  const { id: runId } = repos.runs.create(caseId, mode);
  try {
    return await runWorkflow({ runId, caseId, mode, findings: {}, errors: [] }, onboardingCase, deps);
  } catch (error) {
    // Not an agent failure (those are handled). Whatever it was, the run must not stay RUNNING.
    if (repos.runs.get(runId).status === "RUNNING") repos.runs.finish(runId, { status: "FAILED" });
    throw error;
  }
}

async function runWorkflow(state: WorkflowState, onboardingCase: CaseDetail, deps: Deps): Promise<Run> {
  const { repos, agents, llm, now } = deps;
  const { runId, findings, errors } = state;
  const step = { runId, steps: repos.steps, llm, now, deadline: performance.now() + RUN_BUDGET_MS };
  // Specialists stop early enough to leave the Recommendation agent one full attempt.
  const specialistStep = { ...step, deadline: step.deadline - agents.RECOMMENDATION.timeoutMs };
  let critical = false;

  for (const name of SpecialistName.options) {
    if (critical) {
      repos.steps.skip(runId, name);
      continue;
    }
    const agent: Agent<unknown, AgentFinding> = agents[name];
    const demoAgent = withSimulatedFailure(agent, onboardingCase.simulateFailure);
    const result = await runAgent(demoAgent, onboardingCase, specialistStep);
    if (result.ok) {
      findings[name] = result.output;
      critical = result.output.checks.some(isCriticalFailure);
    } else {
      errors.push({ agent: name, message: result.error });
    }
  }

  const complete = SpecialistName.options.every((name) => findings[name] !== undefined);
  const recommender: Agents["RECOMMENDATION"] = {
    ...agents.RECOMMENDATION,
    // Checked here too, so no recommendation agent can approve a case with a check missing.
    outputSchema: agents.RECOMMENDATION.outputSchema.refine(
      (r) => r.decision !== "APPROVE" || complete,
      "APPROVE requires all three findings"
    )
  };
  const result = await runAgent(recommender, { findings, errors }, step);
  if (!result.ok) return repos.runs.finish(runId, { status: "FAILED" });

  return settle(state, result.output, deps);
}

/** Applies the autonomy gate. Finishing the run and acting on it happen in one transaction. */
function settle(state: WorkflowState, recommendation: Recommendation, { repos, policy }: Deps): Run {
  const gate = applyAutonomy(policy, state.mode, recommendation);

  return repos.transaction(() => {
    // The case may have been decided while this run was in flight. Then the system does not act.
    if (gate.status !== "COMPLETED" || repos.cases.get(state.caseId).status !== "PENDING_REVIEW") {
      return repos.runs.finish(state.runId, { status: "AWAITING_HUMAN", recommendation });
    }
    const run = repos.runs.finish(state.runId, { ...gate, recommendation });
    executeRunDecision(repos, state.runId, policy.level);
    return run;
  });
}

/**
 * A reviewer approves the recommendation, or overrides it with a reason. A FAILED run has no
 * recommendation, so it accepts only an override.
 */
export function decideRun(runId: string, request: DecisionRequest, { repos, policy }: Deps): Run {
  const human = DecisionRequest.parse(request);

  // If the action is refused, the whole transaction rolls back and the run keeps its status.
  return repos.transaction(() => {
    const { status, recommendation } = repos.runs.get(runId);
    if (status === "FAILED" && human.action !== "OVERRIDE") {
      throw new ConflictError("RUN_FAILED_NEEDS_OVERRIDE", `Run ${runId} failed: there is nothing to approve`);
    }
    const choice =
      human.action === "OVERRIDE"
        ? { finalDecision: human.decision, overrideReason: human.reason }
        : recommendation && { finalDecision: recommendation.decision };
    if (!choice) throw new ConflictError("RUN_NOT_AWAITING_HUMAN", `Run ${runId} is ${status}`);

    const run = repos.runs.decide(runId, choice); // refuses RUNNING and COMPLETED runs
    executeRunDecision(repos, runId, policy.level);
    return run;
  });
}
