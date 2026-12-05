import type { OnboardingCase } from "@onboarding/shared";
import type { AgentContext } from "../agents/agent";
import { documentAgent } from "../agents/documentAgent";
import { identityAgent } from "../agents/identityAgent";
import { recommendationAgent } from "../agents/recommendationAgent";
import { riskAgent } from "../agents/riskAgent";
import { openDatabase } from "../db/db";
import { createRepositories } from "../db/repositories";
import { SEED_CASES } from "../db/seedCases";
import type { LlmClient } from "../llm/LlmClient";
import { MockLlmClient } from "../llm/MockLlmClient";
import { autonomyPolicy } from "../orchestrator/autonomy";
import { defaultAgents, type Deps } from "../orchestrator/supervisor";

/** Everything the app needs, on a fresh, seeded in-memory database. */
export function testDeps(): Deps {
  const repos = createRepositories(openDatabase(":memory:"));
  SEED_CASES.forEach((c) => repos.cases.insert(c));
  return {
    repos,
    agents: defaultAgents,
    llm: new MockLlmClient(),
    policy: autonomyPolicy,
    now: () => new Date("2026-06-15T12:00:00Z")
  };
}

export const context = (llm: LlmClient = new MockLlmClient()): AgentContext => ({
  runId: "run_test",
  attempt: 1,
  llm,
  now: () => new Date("2026-06-15T12:00:00Z")
});

/** A private copy, so a test can change it. */
export function seedCase(id: string): OnboardingCase {
  const found = SEED_CASES.find((c) => c.id === id);
  if (!found) throw new Error(`No seed case ${id}`);
  return structuredClone(found);
}

/** All three specialists, each given only the input it may read. */
export async function findingsFor(c: OnboardingCase) {
  return {
    RISK: await riskAgent.run(riskAgent.inputSchema.parse(c), context()),
    DOCUMENT: await documentAgent.run(documentAgent.inputSchema.parse(c), context()),
    IDENTITY: await identityAgent.run(identityAgent.inputSchema.parse(c), context())
  };
}

export async function recommend(c: OnboardingCase, llm?: LlmClient) {
  return recommendationAgent.run({ findings: await findingsFor(c), errors: [] }, context(llm));
}
